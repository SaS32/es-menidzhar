# ── Change log ────────────────────────────────────────────────────────────────
# database.audit() writes short technical notes: "amount=12.5,pm=cash", or the
# whole old row as a dict. They stay in the database exactly as written. This
# file reads them back as text a person understands and can search: Bulgarian
# names, amounts and dates as on the screens, and whose apartment it was about.
import ast
import re

from .database import get_connection
from .formats import date_bg, money_bg, period_bg

SECTIONS = {
    "apartments": "Апартаменти", "owners": "Собственици", "residents": "Живущи",
    "access_chips": "Чипове", "finances": "Финанси", "monthly_fees": "Месечни такси",
    "fee_settings": "Настройки на таксите", "expense_categories": "Категории",
    "advance_payments": "Аванси", "cash_transfers": "Каса ↔ банка",
    "settings": "Настройки", "database": "База данни",
}

ACTIONS = {
    "CREATE": "Добавяне", "UPDATE": "Промяна", "DELETE": "Изтриване",
    "GENERATE": "Генериране", "PAYMENT": "Плащане", "IMPORT": "Импорт",
    "ARCHIVE": "Архивиране", "RESTORE": "Възстановяване",
    "CREDIT_APPLIED": "Приложен аванс", "CREDIT_REVERSED": "Върнат аванс",
    "VERIFY": "Потвърдени данни", "UNVERIFY": "Отпаднало потвърждение",
}

# Name of a column, or of a key in a note → (label, how to show the value).
# What is not listed (ids, time stamps) is of no use to a reader and is left out.
_FIELDS = {
    "number": ("номер", "text"), "floor": ("етаж", "text"), "area_m2": ("кв. м", "number"),
    "ideal_parts": ("ид. части", "number"), "has_dog": ("кучета", "text"),
    "uses_elevator": ("асансьор", "yesno"), "notes": ("бележки", "text"),
    "full_name": ("име", "text"), "name": ("име", "text"), "egn": ("ЕГН", "text"),
    "phone": ("телефон", "text"), "email": ("е-поща", "text"), "address": ("адрес", "text"),
    "role": ("роля", "choice"), "active": ("активен", "yesno"),
    "chip_number": ("чип", "text"), "chip": ("чип", "text"),
    "issued_to": ("издаден на", "text"), "issued_date": ("дата", "date"),
    "type": ("тип", "choice"), "amount": ("сума", "money"), "date": ("дата", "date"),
    "description": ("описание", "text"), "category_id": ("категория", "category"),
    "payment_method": ("плащане", "choice"), "pm": ("плащане", "choice"),
    "unpaid_fees_changed": ("сменени неплатени такси", "text"),
    "residents_count": ("живущи", "text"), "calculated_amount": ("изчислена", "money"),
    "adjustment": ("корекция", "money"), "adjustment_note": ("причина", "text"),
    "final_amount": ("начислено", "money"), "final": ("начислено", "money"),
    "paid_amount": ("платено", "money"), "paid": ("платено", "money"),
    "credit_applied": ("от аванс", "money"), "status": ("статус", "choice"),
    "new_status": ("статус", "choice"), "paid_date": ("платено на", "date"),
    "period": ("месец", "month"), "count": ("брой", "text"),
    "applied": ("приложен аванс", "money"), "reversed": ("върнат аванс", "money"),
    "reversed_credit": ("върнато по таксите", "money"), "remaining": ("остатък", "money"),
    "note": ("бележка", "text"), "direction": ("посока", "choice"),
    "from": ("в сила от", "month"), "valid_from": ("в сила от", "month"),
    "fixed": ("фиксирана", "money"), "fixed_fee": ("фиксирана", "money"),
    "per_res": ("на живущ", "money"), "per_resident_fee": ("на живущ", "money"),
    "dog": ("куче", "money"), "dog_fee": ("куче", "money"),
    "elev": ("асансьор", "money"), "elevator_fee": ("асансьор", "money"),
    "group_name": ("група", "text"),
    "cash": ("каса", "money"), "opening cash": ("каса", "money"), "bank": ("банка", "money"),
    "created": ("добавени", "text"), "skipped": ("пропуснати", "text"),
    "verified_at": ("проверени на", "date"),
}

_CHOICES = {
    "paid": "платено", "partial": "частично", "pending": "очаква",
    "bank": "по банка", "cash": "в брой",
    "income": "приход", "expense": "разход",
    "owner": "собственик", "tenant": "наемател", "resident": "живущ",
    "bank_to_cash": "банка → каса", "cash_to_bank": "каса → банка",
    "active": "активен", "blocked": "блокиран", "lost": "изгубен",
}

_KEY = re.compile(r"(?:^|,)(opening cash|[a-z_]+)=")
_ITEM = re.compile(r"'(\w+)': (?:(None)|(-?\d+(?:\.\d+)?)|'([^'\\]*)')(?:, |}$)")
_EMPTY = (None, "", "None", "NULL")


def _read_row(note):
    """str(dict) of a database row → the dict, or None if it is not one.

    A pattern reads the usual flat row: a search goes through the whole log, and
    literal_eval takes most of a second for every few thousand rows.
    """
    fields, end = {}, 1
    for m in _ITEM.finditer(note, 1):
        if m.start() != end:
            break
        key, none, number, text = m.groups()
        fields[key] = (None if none else text if number is None
                       else float(number) if "." in number else int(number))
        end = m.end()
    if end == len(note):
        return fields
    try:                                    # e.g. a text with an apostrophe
        row = ast.literal_eval(note)
    except (ValueError, SyntaxError):
        return None
    return row if isinstance(row, dict) else None


def _read_note(note):
    """A stored note → dict of its fields, or None when it is plain text."""
    if not note:
        return None
    if note.startswith("{"):
        return _read_row(note)
    keys = list(_KEY.finditer(note))
    if not keys or keys[0].start() != 0:
        return None
    ends = [k.start() for k in keys[1:]] + [len(note)]
    return {k[1]: note[k.end():end] for k, end in zip(keys, ends)}


def _show(kind, value, categories):
    if kind == "money":
        return money_bg(value)
    if kind == "number":
        return f"{float(value):g}".replace(".", ",")
    if kind == "date":
        return date_bg(value)
    if kind == "month":
        return period_bg(value)
    if kind == "yesno":     # may carry an explanation: "0 (не живее тук)"
        flag, _, rest = str(value).partition(" ")
        return ("да" if flag in ("1", "True") else "не") + (f" {rest}" if rest else "")
    if kind == "category":
        return categories.get(int(value), "изтрита")
    if kind == "choice":
        return _CHOICES.get(str(value), str(value))
    return str(value)


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _text(fields, categories):
    shown = []
    for key, value in fields.items():
        if key == "payment_method" and value == "None":     # cleared on purpose
            shown.append("плащане: без избор")
            continue
        if key not in _FIELDS or value in _EMPTY:
            continue
        label, kind = _FIELDS[key]
        try:
            shown.append(f"{label}: {_show(kind, value, categories)}")
        except (TypeError, ValueError):
            shown.append(f"{label}: {value}")
    return " · ".join(shown)


# A fee row has some twenty columns. Before a change to it, only these matter.
_FEE_BEFORE = ("adjustment", "adjustment_note", "final_amount", "paid_amount",
               "credit_applied", "payment_method", "status")


class _Reader:
    """Turns log rows into text. Loads the names it needs once."""

    def __init__(self, conn):
        def table(sql):
            return {r[0]: r for r in conn.execute(sql)}
        self.numbers = {i: r[1] for i, r in table("SELECT id, number FROM apartments").items()}
        self.categories = {i: r[1] for i, r in
                           table("SELECT id, name FROM expense_categories").items()}
        self.finances = table("SELECT id, type, category_id FROM finances")
        self.tariffs = table("SELECT id, valid_from FROM fee_settings")
        self.transfers = table("SELECT id, direction FROM cash_transfers")
        self.fees = table("SELECT id, apt_id, period FROM monthly_fees")
        self.apt_of = {t: table(f"SELECT id, apt_id FROM {t}") for t in
                       ("owners", "residents", "access_chips", "advance_payments")}
        self.apt_of["monthly_fees"] = self.fees

    def _apartment(self, table, record_id, fields):
        """Number of the apartment the row is about, if it is about one."""
        if table == "apartments":
            return self.numbers.get(record_id) or fields.get("number")
        apt_id = fields.get("apt_id") or fields.get("apt")
        if apt_id in _EMPTY:
            row = self.apt_of.get(table, {}).get(record_id)
            apt_id = row and row[1]
        return self.numbers.get(_int(apt_id))

    def _subject(self, table, record_id, fields):
        if table == "finances":
            row = self.finances.get(record_id) or (None, None, None)
            kind = fields.get("type") or row[1]
            category = self.categories.get(fields.get("category_id") or row[2])
            return " — ".join(filter(None, (_CHOICES.get(kind, "").capitalize(), category)))
        if table == "expense_categories":
            return self.categories.get(record_id) or fields.get("name") or ""
        if table == "fee_settings":
            row = self.tariffs.get(record_id)
            return "Тарифа от " + period_bg(row[1]) if row else "Тарифа"
        if table == "cash_transfers":
            row = self.transfers.get(record_id)
            way = fields.get("direction") or (row and row[1])
            return _CHOICES.get(way, "").capitalize()
        if table == "settings":
            return "Начално салдо"
        number = self._apartment(table, record_id, fields)
        parts = [f"Ап. № {number}"] if number else []
        if table == "monthly_fees":
            fee = self.fees.get(record_id)
            period = fields.get("period") or (fee and fee[2])
            if period:
                parts.append(period_bg(period))
        return ", ".join(parts)

    def read(self, row):
        table, action = row["table_name"], row["action"]
        old, new = _read_note(row["old_value"]), _read_note(row["new_value"])
        subject = self._subject(table, row["record_id"], {**(new or {}), **(old or {})})

        if old and table == "monthly_fees" and action != "DELETE":
            old = {k: old.get(k) for k in _FEE_BEFORE}
            if not old["adjustment"]:
                old["adjustment"] = None
            if not old["credit_applied"]:
                old["credit_applied"] = None
        # The month is already in the subject.
        old, new = ({k: v for k, v in f.items() if k != "period"} if f else f for f in (old, new))

        before = _text(old, self.categories) if old else (row["old_value"] or "")
        after = _text(new, self.categories) if new else (row["new_value"] or "")
        if table == "expense_categories" and not new:    # "Ток/Консумативи/expense"
            after = " · ".join(_CHOICES.get(p, p) for p in after.split("/") if p)
        return {
            "id": row["id"], "when": date_bg(row["changed_at"]),
            "section": SECTIONS.get(table, table),
            "action": action, "action_label": ACTIONS.get(action, action),
            "subject": subject, "before": before, "after": after,
        }


def get_audit_log(table_name=None, record_id=None, limit=200):
    """The log as stored, newest first; the time is this computer's local time."""
    conn = get_connection()
    # Stored in UTC (datetime('now')), so it is converted here — old rows too.
    # Ordered by id: rows of the same second would otherwise come out reversed.
    q = """SELECT id, table_name, record_id, action, old_value, new_value, changed_by,
                  datetime(changed_at, 'localtime') AS changed_at
           FROM audit_log WHERE 1=1"""
    params = []
    if table_name:
        q += " AND table_name=?"
        params.append(table_name)
    if record_id:
        q += " AND record_id=?"
        params.append(record_id)
    q += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    rows = conn.execute(q, params).fetchall()
    conn.close()
    return rows


def _normal(text):
    return " ".join(str(text).split()).casefold()


def get_history(table_name=None, query="", limit=500):
    """The log as text for the "История" page.

    `query` is looked up in what the page shows, over the whole log and not only
    in the rows that fit on the page; every word must be found. Returns
    {"rows": the newest `limit`, "total": how many there are}.
    """
    words = _normal(query).split()
    conn = get_connection()
    reader = _Reader(conn)
    total = conn.execute("SELECT COUNT(*) FROM audit_log WHERE ? IS NULL OR table_name=?",
                         (table_name, table_name)).fetchone()[0]
    conn.close()
    # Without a query the newest rows are enough; with one, all are searched.
    log = get_audit_log(table_name, limit=-1 if words else limit)
    if not words:
        return {"rows": [reader.read(r) for r in log], "total": total}

    found = []
    for row in map(reader.read, log):
        text = _normal(" ".join(row[k] for k in (
            "when", "section", "action_label", "subject", "before", "after")))
        # An amount may be typed with a dot; the page shows a comma.
        if all(w in text or w.replace(".", ",") in text for w in words):
            found.append(row)
    return {"rows": found[:limit], "total": len(found)}
