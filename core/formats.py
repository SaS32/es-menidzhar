# ── Numbers and dates, the Bulgarian way ─────────────────────────────────────
# Pure functions: how a typed number is read, and how amounts, dates and months
# are shown. The screens have the same formats in static/js/utils.js.
import math
import re

MONTH_BG = [
    "", "Януари", "Февруари", "Март", "Април", "Май", "Юни",
    "Юли", "Август", "Септември", "Октомври", "Ноември", "Декември",
]


# ── Reading a typed number ────────────────────────────────────────────────────
# Every form an amount may take, with the character that only groups thousands.
# Anything else is refused. The program used to read as far as it understood and
# drop the rest, so "1 250,00" was booked as 1 €.
_FORMS = (
    (re.compile(r"\d+(?:[.,]\d+)?|[.,]\d+"), ""),            # 1250 · 1250,50 · ,50
    (re.compile(r"\d{1,3}(?: \d{3})+(?:[.,]\d+)?"), " "),    # 1 250,50
    (re.compile(r"\d{1,3}(?:\.\d{3})+,\d+"), "."),           # 1.250,50
    (re.compile(r"\d{1,3}(?:,\d{3})+\.\d+"), ","),           # 1,250.50
    (re.compile(r"\d{1,3}(?:\.\d{3}){2,}"), "."),            # 1.250.000
    (re.compile(r"\d{1,3}(?:,\d{3}){2,}"), ","),             # 1,250,000
)
# "1.250" is 1250 to one person and 1,25 to another. For money it is not guessed.
_TWO_MEANINGS = re.compile(r"[1-9]\d{0,2}[.,]\d{3}")


def parse_number(value, money=False):
    """A number typed by a person (or sent as a JSON number) → float.

    Raises ValueError; its text continues the sentence "Полето „…“ …".
    """
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        number = float(value)
        if math.isfinite(number):
            return number
        raise ValueError("трябва да е число")

    typed = " ".join(str(value).split())                 # also non-breaking spaces
    text = re.sub(r" ?(?:€|EUR|евро)$", "", typed, flags=re.IGNORECASE)
    sign, digits = re.fullmatch(r"([-+−–]?) ?(.*)", text).groups()
    if money and _TWO_MEANINGS.fullmatch(digits):
        whole, part = re.split(r"[.,]", digits)
        raise ValueError(f"е двусмислено: „{typed}“ може да е {whole}{part} "
                         f"или {whole},{part[:2]}. Напишете едно от двете.")
    for form, thousands in _FORMS:
        if form.fullmatch(digits):
            if thousands:
                digits = digits.replace(thousands, "")
            number = float(digits.replace(",", "."))
            return -number if sign in ("-", "−", "–") else number
    example = ", например 1250,50" if money else ""
    raise ValueError(f"трябва да е число{example} — въведено е „{typed}“")


# ── Showing ───────────────────────────────────────────────────────────────────

def money_bg(amount):
    """1234.5 → "1234,50 €", 12345.6 → "12 345,60 €" — as fmt() in utils.js."""
    amount = float(amount or 0)
    text = f"{amount:,.2f}" if abs(amount) >= 10000 else f"{amount:.2f}"
    return text.replace(",", "\u00a0").replace(".", ",") + " €"


def date_bg(iso):
    """2026-12-27 → 27.12.2026; with a time → 27.12.2026 10:05. Text that is not
    a date comes back unchanged."""
    m = re.fullmatch(r"(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d:\d\d)(?::\d\d)?)?", str(iso or ""))
    if not m:
        return str(iso or "")
    y, mo, d, time = m.groups()
    return f"{d}.{mo}.{y}" + (f" {time}" if time else "")


def period_bg(period):
    """2026-12 → Декември 2026. Text that is not a month comes back unchanged."""
    m = re.fullmatch(r"(\d{4})-(0[1-9]|1[0-2])", str(period or ""))
    return f"{MONTH_BG[int(m[2])]} {m[1]}" if m else str(period or "")


def period_ranges(periods):
    """Sorted months as text: "Декември 2025 – Февруари 2026, Май 2026"."""
    runs = []                                      # [first, last, number of the last]
    for p in periods:
        nr = int(p[:4]) * 12 + int(p[5:7])
        if runs and nr == runs[-1][2] + 1:
            runs[-1][1:] = p, nr
        else:
            runs.append([p, p, nr])
    texts = []
    for first, last, _ in runs:
        start, end = period_bg(first), period_bg(last)
        if first[:4] == last[:4]:
            start = start.split(" ")[0]            # Януари – Февруари 2026
        texts.append(end if first == last else f"{start} – {end}")
    return ", ".join(texts)
