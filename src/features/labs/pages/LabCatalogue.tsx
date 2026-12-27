import { useEffect, useState } from "react";
import { ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import {
  addRecord,
  all,
  request,
  revivedNote,
} from "../../../shared/api/client";
import type {
  LabMetric,
  LabTestType,
  LabTypeUsage,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { EmptyState, ErrorState, LoadingRows } from "../../../shared/ui/states";
import { useEmergency } from "../../../shared/ui/License";
import { labUnit, plural } from "../../../shared/format";
import {
  FieldRow,
  Note,
  PageHeader,
} from "../../administration/components/bits";
import { FormDialog } from "../../administration/components/FormDialog";

type Data = {
  categories: LabTestType[];
  metrics: LabMetric[];
  usage: LabTypeUsage[];
};
type Action =
  | { kind: "add-category" }
  | { kind: "rename"; category: LabTestType }
  | { kind: "retire"; category: LabTestType }
  | { kind: "add-metric"; category: LabTestType }
  | { kind: "edit-metric"; metric: LabMetric }
  | { kind: "retire-metric"; metric: LabMetric };

/** Why a category cannot be retired, in plain words; empty when it can. */
export function retireBlock(usage: LabTypeUsage | undefined, readings: number) {
  const parts = [];
  if (usage?.reports)
    parts.push(plural(usage.reports, "lab report", "lab reports"));
  if (usage?.orders)
    parts.push(plural(usage.orders, "test order", "test orders"));
  if (parts.length)
    return `Used by ${parts.join(" and ")}, so it stays for history. It cannot be retired.`;
  if (readings)
    return "Retire its readings first, then the category can be retired.";
  return "";
}

/**
 * Settings > Lab tests: the categories and readings staff choose from when they enter a lab
 * report. Readings show in the order reports list them (display order, CBC first to last).
 * Renaming a reading that history uses keeps the old version for those reports.
 */
export function LabCatalogue({ edit }: { edit: boolean }) {
  const emergency = useEmergency(),
    editable = edit && !emergency;
  const [data, setData] = useState<Data>(),
    [error, setError] = useState(""),
    [action, setAction] = useState<Action>(),
    [opened, setOpened] = useState<string[]>([]),
    [tick, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    Promise.all([
      all<LabTestType>("/lab-test-types"),
      all<LabMetric>("/lab-metrics"),
      request<LabTypeUsage[]>("/lab-test-types/usage"),
    ])
      .then(
        ([categories, metrics, usage]) =>
          live && setData({ categories, metrics, usage: usage.data }),
      )
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);
  const reload = () => refresh((n) => n + 1);
  const close = () => setAction(undefined);
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Lab tests"
        description="The lab categories and readings staff choose from when they enter a report. Readings are listed in the order reports show them."
        action={
          editable && (
            <Button onClick={() => setAction({ kind: "add-category" })}>
              <Plus className="size-4" aria-hidden />
              Add category
            </Button>
          )
        }
      />
      {!editable && (
        <Note tone={emergency ? "warn" : "muted"}>
          {emergency
            ? "Read-only emergency mode. The lab list is shown for reference."
            : "Your account can view this list. Ask a Super Admin to change it."}
        </Note>
      )}
      {error ? (
        <ErrorState
          title="The lab list could not be loaded"
          message={error}
          retry={reload}
        />
      ) : !data ? (
        <LoadingRows rows={5} label="Loading lab tests" />
      ) : !data.categories.length ? (
        <EmptyState
          title="No lab categories yet"
          action={
            editable && (
              <Button onClick={() => setAction({ kind: "add-category" })}>
                Add category
              </Button>
            )
          }
        >
          Add a category such as CBC, then the readings it reports.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {data.categories.map((c) => {
            const readings = data.metrics.filter(
              (m) => m.test_type_id === c.id && !m.deleted_at,
            );
            const block = retireBlock(
              data.usage.find((u) => u.test_type_id === c.id),
              readings.length,
            );
            const titleId = "lab-cat-" + c.id,
              isOpen = opened.includes(c.id);
            return (
              <li key={c.id}>
                <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                  <button
                    type="button"
                    id={titleId}
                    aria-expanded={isOpen}
                    aria-controls={titleId + "-readings"}
                    onClick={() =>
                      setOpened((o) =>
                        isOpen ? o.filter((x) => x !== c.id) : [...o, c.id],
                      )
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronRight
                      className={
                        "size-4 shrink-0 text-muted-foreground transition-transform " +
                        (isOpen ? "rotate-90" : "")
                      }
                      aria-hidden
                    />
                    <span className="font-semibold">{c.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {plural(readings.length, "reading", "readings")}
                    </span>
                  </button>
                  {editable && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setAction({ kind: "rename", category: c })
                        }
                        aria-label={"Rename " + c.name}
                      >
                        Rename
                      </Button>
                      {!block && (
                        <Button
                          variant="subtleDanger"
                          size="sm"
                          onClick={() =>
                            setAction({ kind: "retire", category: c })
                          }
                          aria-label={"Retire " + c.name}
                        >
                          Retire
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                {isOpen && (
                  <div
                    id={titleId + "-readings"}
                    className="grid gap-3 px-4 pb-4"
                  >
                    {editable && block && (
                      <p className="text-sm text-muted-foreground">{block}</p>
                    )}
                    {readings.length > 0 && (
                      <Table aria-labelledby={titleId}>
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col" className="w-12 text-right">
                              Order
                            </TableHead>
                            <TableHead scope="col">Reading</TableHead>
                            <TableHead scope="col">Unit</TableHead>
                            {editable && (
                              <TableHead scope="col" className="w-12">
                                <span className="sr-only">More</span>
                              </TableHead>
                            )}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {readings.map((m, i) => (
                            <TableRow key={m.id}>
                              <TableCell className="text-right tabular-nums text-muted-foreground">
                                {i + 1}
                              </TableCell>
                              <TableCell className="font-medium">
                                {m.name}
                              </TableCell>
                              <TableCell>{labUnit(m.unit)}</TableCell>
                              {editable && (
                                <TableCell className="text-right">
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={"More for " + m.name}
                                      >
                                        <MoreHorizontal
                                          className="size-4"
                                          aria-hidden
                                        />
                                      </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                      align="end"
                                      className="w-44"
                                    >
                                      <DropdownMenuItem
                                        onSelect={() =>
                                          setAction({
                                            kind: "edit-metric",
                                            metric: m,
                                          })
                                        }
                                      >
                                        Edit
                                      </DropdownMenuItem>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem
                                        variant="destructive"
                                        onSelect={() =>
                                          setAction({
                                            kind: "retire-metric",
                                            metric: m,
                                          })
                                        }
                                      >
                                        Retire
                                      </DropdownMenuItem>
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                </TableCell>
                              )}
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                    {editable && (
                      <div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setAction({ kind: "add-metric", category: c })
                          }
                          aria-label={"Add reading to " + c.name}
                        >
                          <Plus className="size-4" aria-hidden />
                          Add reading
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {action && <Change action={action} close={close} done={reload} />}
    </div>
  );
}

function Change({
  action,
  close,
  done,
}: {
  action: Action;
  close: () => void;
  done: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(job: () => Promise<string>) {
    setBusy(true);
    setError("");
    try {
      toast.success(await job());
      close();
      done();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const common = { busy, error, close };
  const reason = (
    <FieldRow id="lab-reason" label="Reason" hint="Kept in the audit log.">
      <Input id="lab-reason" name="reason" required className="max-w-md" />
    </FieldRow>
  );
  const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
  switch (action.kind) {
    case "add-category":
      return (
        <FormDialog
          {...common}
          title="Add lab category"
          description="For example CBC or Iron studies. Add its readings next."
          submitLabel="Add category"
          onSubmit={(form) => {
            const name = text(new FormData(form), "name");
            void run(async () => {
              const added = await addRecord<{ id: string }>("/lab-test-types", {
                name,
              });
              return added.revived ? revivedNote(name) : name + " was added";
            });
          }}
        >
          <FieldRow id="lab-name" label="Category name">
            <Input id="lab-name" name="name" required className="max-w-xs" />
          </FieldRow>
        </FormDialog>
      );
    case "rename": {
      const c = action.category;
      return (
        <FormDialog
          {...common}
          title={"Rename " + c.name}
          description="Reports already entered show the new name."
          submitLabel="Rename"
          onSubmit={(form) => {
            const f = new FormData(form);
            const name = text(f, "name");
            void run(async () => {
              await request(
                "/lab-test-types/" + c.id,
                "PATCH",
                { name, reason: text(f, "reason") },
                c.updated_at,
              );
              return c.name + " is now " + name;
            });
          }}
        >
          <FieldRow id="lab-name" label="Category name">
            <Input
              id="lab-name"
              name="name"
              required
              defaultValue={c.name}
              className="max-w-xs"
            />
          </FieldRow>
          {reason}
        </FormDialog>
      );
    }
    case "retire": {
      const c = action.category;
      return (
        <FormDialog
          {...common}
          destructive
          title={"Retire " + c.name + "?"}
          description="It no longer appears when staff enter a lab report. Nothing else changes."
          submitLabel="Retire category"
          onSubmit={(form) => {
            const r = text(new FormData(form), "reason");
            void run(async () => {
              await request(
                "/lab-test-types/" + c.id + "/retire",
                "POST",
                { reason: r },
                c.updated_at,
              );
              return c.name + " was retired";
            });
          }}
        >
          {reason}
        </FormDialog>
      );
    }
    case "add-metric": {
      const c = action.category;
      return (
        <FormDialog
          {...common}
          title={"Add reading to " + c.name}
          description="New readings are listed after the existing ones."
          submitLabel="Add reading"
          onSubmit={(form) => {
            const f = new FormData(form);
            const name = text(f, "name");
            void run(async () => {
              await request("/lab-metrics", "POST", {
                test_type_id: c.id,
                name,
                unit: text(f, "unit"),
              });
              return name + " was added to " + c.name;
            });
          }}
        >
          <FieldRow id="lab-name" label="Reading name">
            <Input id="lab-name" name="name" required className="max-w-xs" />
          </FieldRow>
          <FieldRow
            id="lab-unit"
            label="Unit on the report"
            hint="For example g/dL."
          >
            <Input id="lab-unit" name="unit" required className="max-w-40" />
          </FieldRow>
        </FormDialog>
      );
    }
    case "edit-metric": {
      const m = action.metric;
      return (
        <FormDialog
          {...common}
          title={"Edit " + m.name}
          description="If reports already use this reading, they keep the old name and unit; new reports use the new ones."
          submitLabel="Save reading"
          onSubmit={(form) => {
            const f = new FormData(form);
            void run(async () => {
              await request(
                "/lab-metrics/" + m.id,
                "PATCH",
                {
                  name: text(f, "name"),
                  unit: text(f, "unit"),
                  reason: text(f, "reason"),
                },
                m.updated_at,
              );
              return text(f, "name") + " was saved";
            });
          }}
        >
          <FieldRow id="lab-name" label="Reading name">
            <Input
              id="lab-name"
              name="name"
              required
              defaultValue={m.name}
              className="max-w-xs"
            />
          </FieldRow>
          <FieldRow id="lab-unit" label="Unit on the report">
            <Input
              id="lab-unit"
              name="unit"
              required
              defaultValue={m.unit}
              className="max-w-40"
            />
          </FieldRow>
          {reason}
        </FormDialog>
      );
    }
    case "retire-metric": {
      const m = action.metric;
      return (
        <FormDialog
          {...common}
          destructive
          title={"Retire " + m.name + "?"}
          description="New reports no longer ask for it. Reports that already have it keep their values."
          submitLabel="Retire reading"
          onSubmit={(form) => {
            const r = text(new FormData(form), "reason");
            void run(async () => {
              await request(
                "/lab-metrics/" + m.id + "/retire",
                "POST",
                { reason: r },
                m.updated_at,
              );
              return m.name + " was retired";
            });
          }}
        >
          {reason}
        </FormDialog>
      );
    }
  }
}
