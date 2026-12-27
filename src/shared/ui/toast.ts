import { toast as sonner, type ExternalToast } from "sonner";
import { keepDates } from "@/shared/format/date";

type Message = Parameters<typeof sonner>[0];
type Show = (message: Message, data?: ExternalToast) => string | number;

const keep = <T>(v: T): T => (typeof v === "string" ? (keepDates(v) as T) : v);

/** Sonner's call with each written date in the title and description kept on one line. */
const wrap =
  (show: Show): Show =>
  (message, data) =>
    show(
      keep(message),
      data && { ...data, description: keep(data.description) },
    );

/** The app's toast: Sonner's, with dates that do not break across lines. */
export const toast = Object.assign(wrap(sonner), {
  ...sonner,
  success: wrap(sonner.success),
  error: wrap(sonner.error),
  info: wrap(sonner.info),
  warning: wrap(sonner.warning),
  message: wrap(sonner.message),
  loading: wrap(sonner.loading),
}) as typeof sonner;
