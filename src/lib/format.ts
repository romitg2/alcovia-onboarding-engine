// Display helpers. Times are stored in UTC and always shown in IST.
const TIMEZONE = "Asia/Kolkata";

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: TIMEZONE,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));
}

// The clock bar shows seconds too: "15 Dec, 9:59:50 pm".
export function formatClock(value: string | Date | null | undefined): string {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: TIMEZONE,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(new Date(value));
}

// "3h 20m" between two moments.
export function formatDuration(from: string | Date, to: string | Date): string {
  const minutes = Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export const STAGE_NAMES: Record<string, string> = {
  AWAITING_PARENT_FORM: "Awaiting parent form",
  AWAITING_FIRST_LOGIN: "Awaiting first login",
  ONBOARDING_QUESTIONS: "Onboarding questions",
  ACTIVE: "Active",
};
