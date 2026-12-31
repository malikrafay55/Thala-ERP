import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import { privateSession } from "../../../shared/api/privateSession";
import type {
  Document as Doc,
  PatientHit,
  PatientMatch,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { values } from "../components/fields";
import { RegisterPhoto } from "../components/RegisterPhoto";
import { useRef, useState, useEffect, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/ConfirmDialog";
import { clearError, showError } from "../../../shared/ui/FormSheet";
import { DateField } from "../../../shared/ui/DateField";
import { FileDrop, type Uploaded } from "../../../shared/ui/FileDrop";
import type { LeaveDetail } from "../../../shared/ui/leave";
import { family as loadFamily, submit } from "../api";
import { RemotePicker } from "../../../shared/components/RemotePicker";
import { search } from "../../profile/api";
import type { Family, Intake } from "../types";
import {
  LocationCascader,
  noRegion,
  type Region,
} from "../../../shared/components/LocationCascader";
import { DiagnosisField } from "../../../shared/ui/Fields";
import {
  bloodGroups,
  fatherStatus,
  genders,
  housing,
  labelOf,
  screening,
  splenectomy,
  supportPackages,
  tiers,
  type Choice,
} from "../../../shared/ui/vocab";
import { cn } from "../../../shared/ui/utils";
import { plural } from "../../../shared/format";
import { isoToday } from "../../../shared/format/date";
import { rupees } from "../../../shared/format/figures";

const today = () => isoToday();
const STEPS = ["Child", "Family", "Medical"] as const;
/** Date boxes are controlled here so a restored draft can refill them. */
type Dates = { dob: string; diagnosed_on: string; effective_on: string };
const emptyDates = (): Dates => ({
  dob: "",
  diagnosed_on: "",
  effective_on: today(),
});
/** Papers staff can attach while registering (patient-owned purposes). */
const PAPERS: Choice[] = [
  ["b_form", "B-Form or CRC scan"],
  ["identity", "Identity document"],
  ["referral", "Referral letter"],
];

/** A labelled control in the 0.1.6 field style; "(optional)" in plain grey after the words. */
function F({
  label,
  optional,
  hint,
  wide,
  children,
}: {
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={cn("min-w-0", wide && "sm:col-span-2")}>
      {label}
      {optional && (
        <span className="font-normal text-muted-foreground"> (optional)</span>
      )}
      {children}
      {hint && (
        <small className="mt-1 block font-normal text-muted-foreground">
          {hint}
        </small>
      )}
    </label>
  );
}
function Pick({
  name,
  items,
  value,
  placeholder,
  required = true,
  onChange,
}: {
  name: string;
  items: Choice[];
  value?: string;
  placeholder?: string;
  required?: boolean;
  onChange?: (v: string) => void;
}) {
  return (
    <NativeSelect
      name={name}
      required={required}
      defaultValue={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
    >
      {(placeholder || !value) && (
        <option value="" disabled={required}>
          {placeholder ?? "Choose"}
        </option>
      )}
      {items.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </NativeSelect>
  );
}

/** Step names as plain numbered text; a finished step gets a tick. Each opens its step. */
function Steps({
  current,
  done,
  go,
}: {
  current: number;
  done: boolean[];
  go: (n: number) => void;
}) {
  return (
    <nav aria-label="Registration steps" className="mb-6 border-b pb-4">
      <ol className="flex flex-wrap items-center gap-x-8 gap-y-2">
        {STEPS.map((s, i) => {
          const n = i + 1;
          const state = n === current ? "current" : done[i] ? "done" : "todo";
          return (
            <li key={s}>
              <button
                type="button"
                onClick={() => go(n)}
                aria-current={state === "current" ? "step" : undefined}
                aria-label={`${n}. ${s}${state === "done" ? ", done" : ""}`}
                className={cn(
                  "flex items-baseline gap-2 rounded-sm text-body outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  state === "current" && "font-semibold text-foreground",
                  state === "done" && "text-ok",
                  state === "todo" && "text-muted-foreground",
                )}
              >
                <span className="tabular-nums">{n}.</span>
                <span>{s}</span>
                {state === "done" && (
                  <Check className="size-4 self-center" aria-hidden />
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const controlsIn = (root: Element | null | undefined) =>
  Array.from(
    root?.querySelectorAll<Control>("input, select, textarea") ?? [],
  ).filter((el) => el.type !== "hidden" && el.type !== "file");

export function Registration({
  owner,
  family,
  locations,
  addVillages,
  canBook,
  finish,
}: {
  owner: string;
  family: string;
  /** Can read locations (needed to choose a village). */
  locations: boolean;
  /** Can add a missing village inline. */
  addVillages: boolean;
  canBook: boolean;
  /** Leaves the form: the new child's profile (on Schedule transfusion with `book`), or back. */
  finish: (id: string, book?: boolean) => void;
}) {
  const key = owner + ":registration:" + family;
  type Draft = {
    fields: [string, string, boolean?][];
    f: string;
    area: Region;
    aid: boolean;
    dob?: string;
    dates?: Dates;
    step?: number;
  };
  const [draft, restore] = useState<Draft | null>(() => {
    try {
      return JSON.parse(privateSession.getItem(key) || "null");
    } catch {
      return null;
    }
  });
  const initial = (name: string) =>
    draft?.fields.find(([field]) => field === name)?.[1];
  const [linked, setLinked] = useState<Family>(),
    [f, link] = useState(draft?.f ?? family),
    [area, setArea] = useState<Region>(draft?.area ?? noRegion),
    [err, fail] = useState(""),
    [busy, wait] = useState(false),
    [photo, setPhoto] = useState<Doc>(),
    [papers, setPapers] = useState<Uploaded[]>([]),
    [paper, setPaper] = useState("b_form"),
    [photoBusy, setPhotoBusy] = useState(false),
    [papersBusy, setPapersBusy] = useState(false),
    [dates, setDates] = useState<Dates>(
      draft?.dates ?? { ...emptyDates(), dob: draft?.dob ?? "" },
    ),
    [aid, setAid] = useState(draft?.aid ?? false),
    [step, setStep] = useState(draft?.step ?? 1),
    [done, setDone] = useState([false, false, false]),
    [name, setName] = useState(""),
    [twins, setTwins] = useState<PatientHit[]>([]),
    [typed, setTyped] = useState({
      father_name: "",
      father_cnic: "",
      phone: "",
    }),
    [matches, setMatches] = useState<PatientMatch[]>([]);
  // "Register and book first transfusion" saves, then opens Schedule transfusion on the profile.
  const book = useRef(false);
  const pending = photoBusy || papersBusy;

  // The linked family (a sibling's, or one restored from a draft) is read by its id; the
  // picker searches the rest on the server.
  useEffect(() => {
    if (!f || linked?.id === f) return;
    let live = true;
    loadFamily(f)
      .then((r) => live && setLinked(r.data))
      .catch((e) => live && fail(e.message));
    return () => {
      live = false;
    };
  }, [f, linked?.id]);

  const [generation, reset] = useState(0);
  const ref = useRef<HTMLFormElement>(null),
    dirty = useRef(false),
    leaving = useRef(false),
    timer = useRef<number>(0);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  function discard() {
    clearTimeout(timer.current);
    dirty.current = false;
    privateSession.removeItem(key);
    restore(null);
  }
  function saveDraft() {
    const form = ref.current;
    if (!form || !dirty.current) return;
    const fields = Array.from(form.elements)
      .filter(
        (el): el is HTMLInputElement =>
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement,
      )
      .filter(
        (el) =>
          el.name &&
          !["file", "password", "hidden"].includes(el.type) &&
          el.name !== "confirm_duplicate",
      )
      .map((el) => [el.name, el.value, el.checked]);
    privateSession.setItem(
      key,
      JSON.stringify({ fields, f, area, aid, dates, step }),
    );
  }
  const saveRef = useRef(saveDraft);
  saveRef.current = saveDraft;
  const later = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => saveRef.current(), 0);
  };
  useEffect(() => {
    if (draft) {
      dirty.current = true;
      link(draft.f);
      setArea(draft.area);
      setAid(draft.aid);
    }
    const leave = (e: Event) => {
      if (dirty.current && !leaving.current) {
        saveRef.current();
        e.preventDefault();
        const { retry } = (e as CustomEvent<LeaveDetail>).detail;
        void confirmAction({
          title: "Leave registration?",
          description:
            "Unsaved fields will be kept for this session. Add the photo and papers again when you return.",
          confirmLabel: "Leave",
          cancelLabel: "Stay",
        }).then((yes) => {
          if (!yes) return;
          leaving.current = true;
          retry();
          leaving.current = false;
        });
      }
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        saveRef.current();
        e.preventDefault();
        e.returnValue = true;
      }
    };
    window.addEventListener("leave-form", leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      clearTimeout(timer.current);
      if (!draft || ref.current) saveRef.current();
      window.removeEventListener("leave-form", leave);
      window.removeEventListener("beforeunload", unload);
    };
  }, []);
  useEffect(() => {
    if (!draft) return;
    for (const [field, value, checked] of draft.fields) {
      const el = ref.current?.elements.namedItem(field);
      if (el instanceof HTMLInputElement) {
        if (el.type === "checkbox") el.checked = !!checked;
        else if (el.type !== "file") el.value = value;
      } else if (
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      )
        el.value = value;
    }
    setName(initial("full_name") ?? "");
    setTyped({
      father_name: initial("father_name") ?? "",
      father_cnic: initial("father_cnic") ?? "",
      phone: initial("phone") ?? "",
    });
    // Restored values are unsaved work: announce them the way typing does,
    // so an update or sign-out treats the form as holding entries.
    ref.current?.dispatchEvent(new Event("input", { bubbles: true }));
  }, [draft]);
  // Dates and steps change outside form events; keep the draft current.
  useEffect(() => {
    if (dirty.current) later();
  }, [dates, step, aid]);

  // Duplicate warning while typing: a registered child with the same name.
  useEffect(() => {
    const q = name.trim();
    if (q.length < 3) return setTwins([]);
    const ask = new AbortController();
    const t = setTimeout(
      () =>
        search(q, ask.signal)
          .then((r) =>
            setTwins(
              r.data.filter(
                (x) =>
                  x.full_name.trim().toLowerCase().replace(/\s+/g, " ") ===
                  q.toLowerCase().replace(/\s+/g, " "),
              ),
            ),
          )
          .catch(() => undefined),
      350,
    );
    return () => {
      clearTimeout(t);
      ask.abort();
    };
  }, [name]);

  const shared = linked && linked.id === f ? linked : undefined;

  // Possible match before saving: the same child and father's name, the father's CNIC or the
  // phone. A brother or sister shares the family's CNIC and often its phone, so with a linked
  // family only the child and father's name are compared.
  const fatherName = shared ? shared.father_name : typed.father_name;
  useEffect(() => {
    const ask: Record<string, string> = {};
    if (name.trim().length >= 3 && fatherName.trim().length >= 3) {
      ask.full_name = name;
      ask.father_name = fatherName;
    }
    if (!f) {
      if (typed.father_cnic.replace(/\D/g, "").length === 13)
        ask.father_cnic = typed.father_cnic;
      if (typed.phone.replace(/\D/g, "").length >= 10) ask.phone = typed.phone;
    }
    if (!Object.keys(ask).length) return setMatches([]);
    const stop = new AbortController();
    const t = setTimeout(
      () =>
        request<PatientMatch[]>(
          "/patients/matches?" + new URLSearchParams(ask),
          "GET",
          undefined,
          undefined,
          undefined,
          stop.signal,
        )
          .then((r) => setMatches(r.data))
          .catch(() => undefined),
      350,
    );
    return () => {
      clearTimeout(t);
      stop.abort();
    };
  }, [name, fatherName, typed.father_cnic, typed.phone, f]);
  const why = (m: PatientMatch) =>
    m.reason === "name_and_father"
      ? "same name and father"
      : m.reason === "cnic"
        ? "same father's CNIC"
        : "same phone";
  const sibling = !!family;
  const years = dates.dob
    ? Number(today().slice(0, 4)) -
      Number(dates.dob.slice(0, 4)) -
      Number(today().slice(5) < dates.dob.slice(5))
    : null;

  /** Checks one step's fields; shows a sentence under each problem and focuses the first. */
  function check(n: number, focus = true) {
    const root = stepRefs.current[n - 1];
    const list = controlsIn(root);
    list.forEach(clearError);
    const bad = list.filter((el) => !el.disabled && !el.validity.valid);
    bad.forEach(showError);
    if (bad.length && focus) bad[0].focus();
    return bad.length === 0;
  }
  function go(n: number) {
    setStep(n);
    window.scrollTo?.({ top: 0 });
  }
  function next() {
    if (!check(step)) return;
    setDone((d) => d.map((x, i) => (i === step - 1 ? true : x)));
    go(step + 1);
  }

  const date = (k: keyof Dates) => (v: string) => {
    dirty.current = true;
    setDates((d) => ({ ...d, [k]: v }));
  };

  return (
    <div className="max-w-3xl">
      <div className="pb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {sibling ? "Register a brother or sister" : "Register child"}
        </h1>
        <p className="mt-1 text-body text-muted-foreground">
          {sibling
            ? "Family details are shared with the brother or sister already registered."
            : "Fill in what you know. You can add the rest later from the child's profile."}
        </p>
      </div>
      {draft && (
        <div
          role="status"
          className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-info-border bg-info-surface px-3 py-2 text-body"
        >
          <span>
            Unsaved registration draft restored. Add the photo and papers again
            if needed.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              discard();
              reset((n) => n + 1);
              link(family);
              setArea(noRegion);
              setAid(false);
              setDates(emptyDates());
              setPhoto(undefined);
              setPapers([]);
              setName("");
              setTyped({ father_name: "", father_cnic: "", phone: "" });
              setStep(1);
              setDone([false, false, false]);
            }}
          >
            Discard draft
          </Button>
        </div>
      )}
      <Steps current={step} done={done} go={go} />
      <form
        key={generation}
        ref={ref}
        noValidate
        className="[&_label]:text-sm [&_label]:font-medium"
        onChange={(e) => {
          dirty.current = true;
          later();
          if (
            err.includes("duplicate") &&
            (e.target as HTMLElement).getAttribute("name") !==
              "confirm_duplicate"
          )
            fail("");
        }}
        onInput={(e) => {
          dirty.current = true;
          clearError(e.target as Element);
          const input = e.target as HTMLInputElement;
          if (input.name === "full_name") setName(input.value);
          if (["father_name", "father_cnic", "phone"].includes(input.name))
            setTyped((t) => ({ ...t, [input.name]: input.value }));
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (step < 3) return next();
          if (pending || busy) return;
          // Every step is checked before saving; the first step with a problem opens.
          for (const n of [1, 2, 3])
            if (!check(n, false)) {
              go(n);
              setTimeout(() => check(n));
              return;
            }
          const data = new FormData(e.currentTarget);
          wait(true);
          try {
            const v = values(data);
            const body: Intake = {
              ...v,
              family: f ? { id: f } : v.family,
              media_ids: [
                ...(photo ? [photo.id] : []),
                ...papers.map((d) => d.id),
              ],
              confirm_duplicate: data.has("confirm_duplicate"),
            };
            const saved = (await submit(body)).data.id;
            discard();
            finish(saved, canBook && book.current);
          } catch (e) {
            // Enter after a refused save registers without booking unless that button is pressed again.
            book.current = false;
            fail((e as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        {/* Lifecycle starts as active on the registration day (set by the clinic, not typed). */}
        <input type="hidden" name="lifecycle_status" value="active" />
        <input type="hidden" name="status_date" value={today()} />

        <div
          ref={(el) => {
            stepRefs.current[0] = el;
          }}
          hidden={step !== 1}
          aria-label="Child"
          role="group"
          className="grid gap-x-6 gap-y-5 sm:grid-cols-2"
        >
          <F label="Child's full name">
            <Input
              name="full_name"
              dir="auto"
              required
              maxLength={120}
              defaultValue=""
            />
          </F>
          <F label="Boy or girl">
            <Pick name="gender" items={genders} placeholder="Choose" />
          </F>
          {twins.length > 0 && (
            <div
              role="alert"
              className="rounded-md border border-warn-border bg-warn-surface px-4 py-3 text-body sm:col-span-2"
            >
              <p>
                <span className="font-semibold text-warn">
                  {twins.length === 1
                    ? "A child with this name is already registered:"
                    : "Children with this name are already registered:"}
                </span>{" "}
                {twins
                  .map(
                    (t) =>
                      `${t.full_name}, ${t.reg_no}${t.father_name ? ", father " + t.father_name : ""}${t.area ? ", " + t.area : ""}`,
                  )
                  .join("; ")}
                .
              </p>
              <p className="mt-1">
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => finish(twins[0].id)}
                >
                  Open that record
                </Button>{" "}
                or carry on if this is a different child. You will be asked to
                confirm before saving.
              </p>
            </div>
          )}
          <F
            label="Date of birth"
            hint={
              years != null && years >= 0
                ? `${plural(years, "year", "years")} old`
                : undefined
            }
          >
            <DateField
              name="dob"
              required
              value={dates.dob}
              onChange={date("dob")}
              className="mt-1.5"
            />
          </F>
          <F label="Blood group">
            <Pick name="blood_group" items={bloodGroups} placeholder="Choose" />
          </F>
          <RegisterPhoto
            name={name}
            photo={photo}
            change={(d) => {
              dirty.current = true;
              setPhoto(d);
            }}
            pending={setPhotoBusy}
          />
          {locations ? (
            <LocationCascader
              value={area}
              change={(region) => {
                setArea(region);
                if (dirty.current) later();
              }}
              defaultDistrict="Kotli"
              allowCreate={addVillages}
              search
            />
          ) : (
            <p className="sm:col-span-2" role="alert">
              Location access is needed to choose the child's village. Ask an
              administrator to allow viewing Locations.
            </p>
          )}
          <F label="Home address" wide>
            <Input name="address" dir="auto" required maxLength={300} />
          </F>
          <F
            label="Phone to call"
            hint="We call this number when a transfusion is due."
          >
            <Input name="phone" type="tel" required />
          </F>
          <F label="Second phone" optional>
            <Input name="secondary_phone" type="tel" />
          </F>
          <F
            label="B-Form number"
            optional
            hint="13 digits, from the NADRA B-Form."
          >
            <Input name="b_form" maxLength={40} />
          </F>
        </div>

        <div
          ref={(el) => {
            stepRefs.current[1] = el;
          }}
          hidden={step !== 2}
          aria-label="Family"
          role="group"
          className="grid gap-8"
        >
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            <div className="grid min-w-0 gap-1 sm:col-span-2">
              <RemotePicker<Family>
                label="Family"
                name="family_link"
                path="/families"
                value={f}
                selected={shared}
                pick={(x) => {
                  setLinked(x);
                  link(x?.id ?? "");
                }}
                placeholder="New family. Type a father's name, family code or CNIC"
                option={(x) => ({
                  label: x.family_code + ", " + x.father_name,
                  hint: x.father_cnic ?? undefined,
                })}
              />
              {!sibling && (
                <small className="block font-normal text-muted-foreground">
                  Leave empty for a new family, or find a family already
                  registered to share its household details.
                </small>
              )}
            </div>
            {shared && (
              <div className="rounded-md border px-4 py-4 text-body sm:col-span-2">
                <p className="font-semibold">
                  Family details are shared with {shared.father_name}'s family (
                  {shared.family_code}).
                </p>
                <p className="mt-1 text-muted-foreground">
                  A change from any linked child's record updates them all.
                </p>
                <dl className="mt-3 grid grid-cols-[minmax(9rem,auto)_1fr] gap-x-6 gap-y-1.5">
                  {(
                    [
                      [
                        "Father",
                        shared.father_name +
                          (shared.father_alive ? "" : ", deceased"),
                      ],
                      ["Father's CNIC", shared.father_cnic ?? "Not recorded"],
                      ["Mother", shared.mother_name ?? "Not recorded"],
                      ["Monthly income", rupees(shared.income_paisa)],
                      [
                        "Household",
                        `${plural(shared.members, "person", "people")}, ${shared.earners} earning`,
                      ],
                      ["Housing", labelOf(housing, shared.housing)],
                      ["Support level", labelOf(tiers, shared.tier)],
                    ] as [string, string][]
                  ).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {!f && (
              <>
                <F label="Father's name">
                  <Input
                    name="father_name"
                    dir="auto"
                    required
                    maxLength={120}
                  />
                </F>
                <F label="Father is">
                  <Pick
                    name="father_alive"
                    items={fatherStatus}
                    value="alive"
                  />
                </F>
                <F label="Father's CNIC" optional hint="13 digits.">
                  <Input name="father_cnic" maxLength={15} />
                </F>
                <F label="Father's work" optional>
                  <Input name="occupation" dir="auto" maxLength={120} />
                </F>
                <F label="Where he works" optional>
                  <Input name="work_details" dir="auto" maxLength={200} />
                </F>
                <F label="Mother's name" optional>
                  <Input name="mother_name" dir="auto" maxLength={120} />
                </F>
                <F label="Mother's work" optional>
                  <Input name="mother_occupation" dir="auto" maxLength={120} />
                </F>
              </>
            )}
          </div>
          {!f && (
            <fieldset className="m-0 grid gap-x-6 gap-y-5 border-0 p-0 sm:grid-cols-2">
              <legend className="mb-3 text-base font-semibold">
                Household
              </legend>
              <F label="Monthly family income (Rs)">
                <Input
                  name="income_pkr"
                  type="number"
                  required
                  min={0}
                  step="0.01"
                />
              </F>
              <F label="Housing">
                <Pick name="housing" items={housing} placeholder="Choose" />
              </F>
              <F label="People in the household">
                <Input name="members" type="number" required min={1} />
              </F>
              <F label="People earning">
                <Input name="earners" type="number" required min={0} />
              </F>
              <F label="Children with thalassemia">
                <Input
                  name="affected_children"
                  type="number"
                  required
                  min={0}
                />
              </F>
              <F label="Support level">
                <Pick name="tier" items={tiers} placeholder="Choose" />
              </F>
              <F label="Notes from the home visit" optional wide>
                <Input name="verification_notes" dir="auto" maxLength={300} />
              </F>
            </fieldset>
          )}
        </div>

        <div
          ref={(el) => {
            stepRefs.current[2] = el;
          }}
          hidden={step !== 3}
          aria-label="Medical"
          role="group"
          className="grid gap-8"
        >
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            <DiagnosisField
              value={initial("diagnosis_other") || initial("diagnosis_preset")}
            />
            <F label="Date diagnosed" optional>
              <DateField
                name="diagnosed_on"
                value={dates.diagnosed_on}
                onChange={date("diagnosed_on")}
                className="mt-1.5"
              />
            </F>
            <F label="Hospital where diagnosed" optional>
              <Input name="diagnosis_center" dir="auto" maxLength={150} />
            </F>
            <F label="Spleen removed">
              <Pick name="splenectomy" items={splenectomy} value="unknown" />
            </F>
            <F
              label="Allergies"
              optional
              hint="Medicines or foods the child reacts to. Write None if the parent says there are none."
            >
              <Input name="allergies" dir="auto" maxLength={200} />
            </F>
            <F label="Treatment before coming here" optional>
              <Input name="previous_treatments" dir="auto" maxLength={300} />
            </F>
            <F label="Hepatitis B">
              <Pick name="hep_b" items={screening} value="unknown" />
            </F>
            <F label="Hepatitis C">
              <Pick name="hep_c" items={screening} value="unknown" />
            </F>
            <F label="HIV">
              <Pick name="hiv" items={screening} value="unknown" />
            </F>
            <F label="Clinical notes" optional wide>
              <Input name="clinical_notes" dir="auto" maxLength={500} />
            </F>
          </div>
          <fieldset className="m-0 grid gap-x-6 gap-y-4 border-0 p-0 sm:grid-cols-2">
            <legend className="mb-3 text-base font-semibold">
              Support from the centre
            </legend>
            {supportPackages.map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 font-normal">
                <input
                  type="checkbox"
                  name={k}
                  className="m-0 size-4 w-auto! accent-primary"
                  onChange={
                    k === "financial_assistance"
                      ? (e) => setAid(e.target.checked)
                      : undefined
                  }
                />
                {label.charAt(0) + label.slice(1).toLowerCase()}
              </label>
            ))}
            <F
              label="Monthly stipend (Rs)"
              optional
              hint={
                aid
                  ? "Leave empty if none."
                  : "Tick Financial assistance to set a stipend."
              }
            >
              <Input
                name="monthly_stipend_pkr"
                type="number"
                min={0}
                disabled={!aid}
              />
            </F>
            <F label="Support starts">
              <DateField
                name="effective_on"
                required
                value={dates.effective_on}
                onChange={date("effective_on")}
                className="mt-1.5"
              />
            </F>
            <F label="Reason">
              <Input
                name="reason"
                required
                maxLength={200}
                defaultValue="Initial assessment"
              />
            </F>
            <F label="Support notes" optional>
              <Input name="notes" dir="auto" maxLength={300} />
            </F>
          </fieldset>
          <div className="grid gap-2">
            <span className="text-base font-semibold">
              Papers{" "}
              <span className="text-sm font-normal text-muted-foreground">
                (optional)
              </span>
            </span>
            <p className="text-sm text-muted-foreground">
              B-Form or CRC scan, identity document, referral letter. They are
              kept under Documents.
            </p>
            <label className="max-w-xs">
              What are these files
              <NativeSelect
                value={paper}
                onChange={(e) => setPaper(e.target.value)}
                data-paper-purpose
              >
                {PAPERS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <FileDrop
              key={generation}
              label="Add scans or photos of the papers"
              purpose={paper}
              ownerKind="patient"
              value={papers}
              onChange={(next) => {
                dirty.current = true;
                setPapers(next);
              }}
              onBusy={setPapersBusy}
            />
          </div>
          {err && (
            <p
              role="alert"
              className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"
            >
              {err}
            </p>
          )}
          {err.includes("duplicate") && (
            <label className="flex items-center gap-2 font-normal">
              <input
                type="checkbox"
                name="confirm_duplicate"
                required
                className="m-0 size-4 w-auto! accent-primary"
              />
              This is a different child. Register anyway.
            </label>
          )}
        </div>

        <footer className="sticky bottom-0 z-10 mt-8 -mx-3 -mb-2 flex flex-wrap items-center justify-between gap-3 border-t bg-card px-3 py-3 shadow-[0_-6px_12px_-8px_rgb(0_0_0/0.18)]">
          {/* In the sticky bar, so it is on screen while the phone or names are typed. */}
          {matches.length > 0 && (
            <section
              aria-label="Possible match"
              className="grid basis-full gap-1 rounded-md border border-warn-border bg-warn-surface px-3 py-2 text-body"
            >
              {matches.slice(0, 3).map((m) => (
                <p
                  key={m.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1"
                >
                  <span>
                    <span className="font-semibold text-warn">
                      Possible match:
                    </span>{" "}
                    {m.reg_no}, {m.full_name}, father {m.father_name}, {why(m)}.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={"Open " + m.reg_no}
                    onClick={() => finish(m.id)}
                  >
                    Open
                  </Button>
                </p>
              ))}
              {matches.length > 3 && (
                <p className="text-muted-foreground">
                  {plural(matches.length - 3, "more match", "more matches")}.
                  Search the patient list to see them all.
                </p>
              )}
            </section>
          )}
          <Button
            type="button"
            variant="ghost"
            onClick={async () => {
              if (step > 1) return go(step - 1);
              if (
                dirty.current &&
                !(await confirmAction({
                  title: "Discard this unsaved registration?",
                  description: "The fields you typed will be cleared.",
                  confirmLabel: "Discard",
                  cancelLabel: "Keep editing",
                  destructive: true,
                }))
              )
                return;
              discard();
              finish("");
            }}
          >
            {step > 1 ? "Back" : "Cancel"}
          </Button>
          {step < 3 ? (
            <Button type="submit">
              {step === 1 ? "Next: Family" : "Next: Medical"}
            </Button>
          ) : (
            <span className="flex flex-wrap justify-end gap-2">
              <Button
                type="submit"
                variant="outline"
                disabled={busy || pending || (!!f && !shared)}
                onClick={() => {
                  book.current = false;
                }}
              >
                {busy && !book.current
                  ? "Saving…"
                  : sibling
                    ? "Register sibling"
                    : "Register child"}
              </Button>
              {canBook && (
                <Button
                  type="submit"
                  disabled={busy || pending || (!!f && !shared)}
                  onClick={() => {
                    book.current = true;
                  }}
                >
                  {busy && book.current
                    ? "Saving…"
                    : "Register and book first transfusion"}
                </Button>
              )}
            </span>
          )}
        </footer>
      </form>
    </div>
  );
}
