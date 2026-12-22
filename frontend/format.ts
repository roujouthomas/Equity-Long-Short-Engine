const numberFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 })
const compactFormat = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 2 })
const dayFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" })
const unsafeCharacters: Record<string, string> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}

export const escape = (value: string) => value.replace(/[&<>"']/g, (char) => unsafeCharacters[char]!)
export const label = (value: string | null) => escape(value ?? "—")
export const date = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? dayFormat.format(new Date(value))
  : "—"

export function quantity(value: string | number | null, unit = "", signed = false, compact = false) {
  if (value === null || !Number.isFinite(Number(value))) return "—"
  const number = Number(value)
  const formatted = (compact ? compactFormat : numberFormat).format(number)
  return `${signed && number > 0 ? "+" : ""}${formatted.replace("-", "−")}${unit === "%" ? " %" : unit ? " " + escape(unit) : ""}`
}

export function change(value: string | null, unit = "%") {
  const sign = Number(value)
  return `<span class="${sign > 0 ? "up" : sign < 0 ? "down" : ""}">${quantity(value, unit, true)}</span>`
}

export function webUrl(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" || url.protocol === "http:" ? escape(url.href) : null
  } catch {
    return null
  }
}

export { countryLabel as countryName } from "./labels.ts"
