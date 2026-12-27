# The HTTP layer: guards, validation, exports, PDFs.
import re
from datetime import datetime, timezone
from urllib.parse import unquote

import core
from conftest import fee_of


def test_foreign_host_is_refused(client):
    """DNS rebinding: the attacker's own domain resolves to 127.0.0.1."""
    r = client.get("/api/apartments", headers={"Host": "evil.example:5050"})
    assert r.status_code == 403
    assert client.get("/api/apartments", headers={"Host": "localhost:5050"}).status_code == 200
    assert client.get("/api/apartments", headers={"Host": "127.0.0.1:5050"}).status_code == 200


def test_cross_site_write_is_refused(client):
    r = client.post("/api/apartments", json={"number": "1"},
                    headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    r = client.post("/api/apartments", json={"number": "1"},
                    headers={"Origin": "http://localhost:5050"})
    assert r.status_code == 200


def test_names_are_required(client):
    apt = client.post("/api/apartments", json={"number": "1"}).get_json()["id"]
    r = client.post("/api/residents", json={"apt_id": apt, "full_name": "  "})
    assert r.status_code == 400 and "Три имена" in r.get_json()["error"]
    r = client.post(f"/api/apartments/{apt}/owner", json={"full_name": ""})
    assert r.status_code == 400
    r = client.post("/api/chips", json={"apt_id": apt, "chip_number": ""})
    assert r.status_code == 400


def test_unknown_ids_answer_404_not_500(client):
    assert client.put("/api/finance/fees/999", json={"status": "paid"}).status_code == 404
    assert client.delete("/api/finance/advance-payments/999").status_code == 404
    assert client.delete("/api/finance/transactions/999").status_code == 404
    assert client.delete("/api/apartments/999").status_code == 404
    assert client.get("/api/apartments/999/detail").status_code == 404
    assert client.post("/api/finance/fees/999/pay",
                       json={"amount": 5, "date": "2026-01-01"}).status_code == 404


def test_duplicate_apartment_number_is_a_400(client):
    client.post("/api/apartments", json={"number": "1"})
    r = client.post("/api/apartments", json={"number": "1"})
    assert r.status_code == 400 and "номер" in r.get_json()["error"]


def test_owner_lives_here_through_the_api(client):
    apt = client.post("/api/apartments", json={"number": "1"}).get_json()["id"]
    client.post(f"/api/apartments/{apt}/owner",
                json={"full_name": "Иван Иванов", "phone": "0888", "lives_here": True})
    d = client.get(f"/api/apartments/{apt}/detail").get_json()
    assert d["owner_is_resident"] is True
    assert [(r["full_name"], r["role"]) for r in d["residents"]] == [("Иван Иванов", "owner")]


def test_transaction_date_is_validated_and_sets_the_period(client):
    r = client.post("/api/finance/transactions",
                    json={"type": "expense", "amount": 10, "date": "13.11.2026"})
    assert r.status_code == 400
    r = client.post("/api/finance/transactions",
                    json={"type": "expense", "amount": -10, "date": "2026-11-13"})
    assert r.status_code == 400
    r = client.post("/api/finance/transactions",
                    json={"type": "expense", "amount": 10, "date": "2026-11-13",
                          "period": "2026-03"})
    assert r.status_code == 200
    rows = client.get("/api/finance/transactions?period=2026-11").get_json()
    assert len(rows) == 1 and rows[0]["period"] == "2026-11"


def test_amounts_are_read_as_typed_or_refused(client):
    """"1 250,00" used to be booked as 1 € — silently."""
    def add(amount):
        return client.post("/api/finance/transactions",
                           json={"type": "expense", "amount": amount, "date": "2026-11-13"})
    for typed in ("1 250,00", "1\u00a0250,00", "1.250,00", "1250", 1250, "1250,00 €"):
        assert add(typed).get_json()["amount"] == 1250.0, typed
    rows = client.get("/api/finance/transactions?period=2026-11").get_json()
    assert [t["amount"] for t in rows] == [1250.0] * 6

    for typed in ("1.250", "12,5O", "12 50", "сто", "", "  ", "nan", "inf", True, "0", "-5"):
        r = add(typed)
        assert r.status_code == 400 and "Сума" in r.get_json()["error"], typed
    assert "1250 или 1,25" in add("1.250").get_json()["error"]
    assert len(client.get("/api/finance/transactions?period=2026-11").get_json()) == 6


def test_every_money_field_refuses_an_unclear_amount(client, building):
    a1, _ = building
    core.generate_monthly_fees("2026-01")
    fid = fee_of(a1, "2026-01")["id"]
    adv = core.record_advance_payment(a1, 5.0, "2026-01-05")
    day = "2026-01-10"
    tariff = {"valid_from": "2026-01", "fixed_fee": 1, "per_resident_fee": 1,
              "dog_fee": 1, "elevator_fee": 1}
    fields = [
        ("post", f"/api/finance/fees/{fid}/pay", {"amount": 1, "date": day}, ["amount"]),
        ("put", f"/api/finance/fees/{fid}", {"adjustment": 0}, ["adjustment"]),
        ("post", "/api/finance/advance-payments",
         {"apt_id": a1, "amount": 1, "date": day}, ["amount"]),
        ("put", f"/api/finance/advance-payments/{adv}",
         {"amount": 5, "remaining": 5, "date": day}, ["amount", "remaining"]),
        ("post", "/api/finance/transactions",
         {"type": "income", "amount": 1, "date": day}, ["amount"]),
        ("post", "/api/finance/transfers",
         {"amount": 1, "date": day, "direction": "bank_to_cash"}, ["amount"]),
        ("post", "/api/finance/opening-balances", {"cash": 0, "bank": 0}, ["cash", "bank"]),
        ("post", "/api/finance/fee-settings", tariff,
         ["fixed_fee", "per_resident_fee", "dog_fee", "elevator_fee"]),
    ]
    before = client.get("/api/audit").get_json()["total"]
    for method, url, data, names in fields:
        for name in names:
            for typed in ("1.250", "12,5O"):
                r = getattr(client, method)(url, json={**data, name: typed})
                assert r.status_code == 400, (url, name, typed)
    assert client.get("/api/audit").get_json()["total"] == before      # nothing was saved


def test_a_negative_number_cannot_lower_the_fees(client, building):
    """A tariff of -3 or -2 dogs took money off every fee, without a word."""
    a1, _ = building
    apt = {"number": "1", "floor": -1, "area_m2": 80, "ideal_parts": 5, "has_dog": 1}
    tariff = {"valid_from": "2026-01", "fixed_fee": 10, "per_resident_fee": 5,
              "dog_fee": 3, "elevator_fee": 0}
    for method, url, data, fields in (
            ("post", "/api/finance/fee-settings", tariff,
             {"fixed_fee": "Фиксирана такса", "per_resident_fee": "Такса на живущ",
              "dog_fee": "Добавка куче", "elevator_fee": "Такса асансьор"}),
            ("put", f"/api/apartments/{a1}", apt,
             {"has_dog": "Кучета", "area_m2": "Кв. м", "ideal_parts": "Ид. части"}),
            ("post", "/api/apartments", {**apt, "number": "3"},
             {"has_dog": "Кучета", "area_m2": "Кв. м", "ideal_parts": "Ид. части"})):
        assert getattr(client, method)(url, json=data).status_code == 200     # zero and a basement are fine
        before = client.get("/api/audit").get_json()["total"]
        for field, label in fields.items():
            r = getattr(client, method)(url, json={**data, "number": "4", field: "-2"})
            assert r.status_code == 400, (url, field)
            assert r.get_json()["error"] == f"Полето „{label}“ не може да е отрицателно число"
        assert client.get("/api/audit").get_json()["total"] == before          # nothing was saved
    r = client.post("/api/apartments/import", json={"rows": [{"number": "5"}, {"number": "6", "area_m2": -5}]})
    assert r.status_code == 400 and "Кв. м (ред 2)" in r.get_json()["error"]
    assert [a["number"] for a in client.get("/api/apartments").get_json()] == ["1", "2", "3"]

    # A discount and an account in the red are real, and stay possible.
    core.generate_monthly_fees("2026-01")
    fee = fee_of(a1, "2026-01")
    assert client.put(f"/api/finance/fees/{fee['id']}",
                      json={"adjustment": "-2", "adjustment_note": "отстъпка", "status": "pending"}).status_code == 200
    assert fee_of(a1, "2026-01")["final_amount"] == fee["calculated_amount"] - 2
    assert client.post("/api/finance/opening-balances", json={"cash": 0, "bank": "-50"}).status_code == 200


def test_every_report_with_debts_and_a_lettered_apartment(client, building, monkeypatch):
    """„12А“ next to „1“ among the debtors made the monthly and the period report
    fail, and so did "</b>" in a name; dates and months were printed as 2026-01."""
    from reports import pdf_generator as pdf
    texts, paragraph, document = [], pdf._p, pdf.SimpleDocTemplate
    def printed(*a, **k):
        p = paragraph(*a, **k)
        texts.append(p.getPlainText())
        return p
    monkeypatch.setattr(pdf, "_p", printed)
    monkeypatch.setattr(pdf, "SimpleDocTemplate", lambda *a, **k: (
        texts.append(k["title"]), document(*a, **k))[1])

    a1, _ = building
    a3 = core.create_apartment("12А", 2, 50, 3.0, 0, "")
    core.save_owner(a3, "Ана </b> & Ко <ana@example.com>", "", "", "", "", "")
    for period in ("2026-01", "2026-02"):
        core.generate_monthly_fees(period)
    fid = fee_of(a1, "2026-01")["id"]
    core.pay_fee(fid, 5, "2026-01-10", "cash")

    def report(url, **data):
        texts.clear()
        r = client.post("/api/reports/" + url, json=data)
        assert r.status_code == 200, (url, r.get_json())
        assert not re.search(r"\d{4}-\d\d", " ".join(texts)), (url, texts)
        return texts

    report("generate/2026-01")
    t = report("generate-range", period_from="2026-01", period_to="2026-02")
    assert [x for x in t if x.startswith("№ ")] == ["№ 1", "№ 2", "№ 12А"]
    assert t.count("Януари – Февруари 2026") == 3
    t = report("generate-cash", date_from="2026-01-01", date_to="2026-01-31")
    assert "Период: 01.01.2026 — 31.01.2026" in t
    assert "Ана </b> & Ко <ana@example.com>" in " ".join(report("generate-residents"))
    assert "Ана </b> & Ко <ana@example.com>" in " ".join(report(f"generate-statement/{a3}"))
    report(f"generate-statement/{a1}")
    report(f"generate-receipt/{fid}")


def test_pay_and_documents(client, building):
    a1, _ = building
    core.generate_monthly_fees("2026-01")
    fid = fee_of(a1, "2026-01")["id"]

    # No payment yet → no receipt.
    assert client.post(f"/api/reports/generate-receipt/{fid}").status_code == 400

    r = client.post(f"/api/finance/fees/{fid}/pay",
                    json={"amount": "23,00", "date": "2026-01-10", "payment_method": "cash"})
    assert r.status_code == 200 and r.get_json()["applied"] == 23.0

    for url in (f"/api/reports/generate-receipt/{fid}",
                f"/api/reports/generate-statement/{a1}"):
        r = client.post(url)
        assert r.status_code == 200, r.get_json()
        pdf = client.get("/api/reports/view/" + r.get_json()["filename"])
        assert pdf.status_code == 200 and pdf.data[:4] == b"%PDF"

    st = client.get(f"/api/apartments/{a1}/statement").get_json()
    assert (st["total_billed"], st["total_paid"], st["total_owed"]) == (23.0, 23.0, 0.0)


def test_pay_from_the_apartment_detail(client, building):
    """The apartment detail lists fees from /statement and pays them by id, so
    each row must carry what the payment dialog needs."""
    a1, _ = building
    core.generate_monthly_fees("2026-01")
    core.generate_monthly_fees("2026-02")

    def rows():
        fees = client.get(f"/api/apartments/{a1}/statement").get_json()["fees"]
        return {f["period"]: f for f in fees}

    jan = rows()["2026-01"]
    assert (jan["final_amount"], jan["paid_amount"], jan["owed"]) == (23.0, 0.0, 23.0)

    # 30 for a fee of 23 → January is closed, 7 go towards February.
    r = client.post(f"/api/finance/fees/{jan['id']}/pay",
                    json={"amount": 30, "date": "2026-02-10", "payment_method": "cash"})
    assert r.get_json()["applied"] == 23.0
    assert r.get_json()["others"] == [{"period": "2026-02", "amount": 7.0, "status": "partial"}]
    after = rows()
    assert (after["2026-01"]["status"], after["2026-01"]["owed"]) == ("paid", 0.0)
    assert (after["2026-02"]["status"], after["2026-02"]["owed"]) == ("partial", 16.0)


def test_generate_and_delete_for_one_apartment_only(client, building):
    a1, a2 = building
    url = "/api/finance/fees/generate/2026-01"
    assert client.post(url, json={"apt_id": a1}).get_json()["generated"] == 1
    assert [f["apt_id"] for f in client.get("/api/finance/fees/2026-01").get_json()] == [a1]

    # The building-wide button then fills in the rest.
    assert client.post(url, json={}).get_json()["generated"] == 1
    other = fee_of(a2, "2026-01")

    # Recalculated for one apartment; the other one's row is the very same.
    core.add_resident(a1, "Нов Живущ", "", "", "", "resident")
    core.add_resident(a2, "Друг Живущ", "", "", "", "resident")
    client.post(url, json={"apt_id": a1, "regenerate": True})
    assert fee_of(a1, "2026-01")["final_amount"] == 28.0
    assert fee_of(a2, "2026-01") == other

    # A broken id must never turn into "the whole building".
    for bad in ("abc", ""):
        assert client.delete(f"/api/finance/fees/2026-01?apt_id={bad}").status_code == 400
        assert client.post(url, json={"apt_id": bad, "regenerate": True}).status_code == 400
    assert client.post(url, json={"apt_id": 999}).status_code == 404

    assert client.delete(f"/api/finance/fees/2026-01?apt_id={a1}").get_json()["deleted"] == 1
    assert [f["apt_id"] for f in client.get("/api/finance/fees/2026-01").get_json()] == [a2]


def test_generating_for_one_apartment_uses_its_advance(client, building):
    a1, _ = building
    core.record_advance_payment(a1, 30.0, "2026-01-05", "", "cash")
    client.post("/api/finance/fees/generate/2026-01", json={"apt_id": a1})
    assert fee_of(a1, "2026-01")["status"] == "paid"
    # Money on it → not deleted.
    r = client.delete(f"/api/finance/fees/2026-01?apt_id={a1}").get_json()
    assert (r["deleted"], r["kept"]) == (0, 1)


def test_apartment_fees_csv(client, building):
    # Number and database id differ, as they do in any real building, and the
    # number ends in a Cyrillic letter, which an HTTP header cannot carry as is.
    apt = core.create_apartment("12А", 3, 70, 4.5, 0, "")
    core.add_resident(apt, "Нина Нинова", "", "", "", "resident")
    core.generate_monthly_fees("2026-01")
    core.generate_monthly_fees("2026-02")
    r = client.get(f"/api/export/apartment-fees/{apt}.csv")
    lines = r.data.decode("utf-8-sig").strip().split("\r\n")
    assert lines[0].startswith("Апартамент;Месец;")
    assert [x.split(";")[:2] for x in lines[1:]] == [["12А", "2026-02"], ["12А", "2026-01"]]
    assert "15,00" in lines[1]
    disposition = r.headers["Content-Disposition"]
    assert disposition.isascii() and unquote(disposition).endswith("taksi_ap_12А.csv")
    assert client.get("/api/export/apartment-fees/999.csv").status_code == 404


def test_apartment_payment_method_goes_into_new_fees(client, building):
    a1, a2 = building
    core.set_apartment_verified(a1)
    core.generate_monthly_fees("2026-01")
    core.generate_monthly_fees("2026-02")
    core.pay_fee(fee_of(a1, "2026-01")["id"], 5.0, "2026-01-10", "bank")     # part-paid by bank
    url = f"/api/apartments/{a1}/payment-method"

    # Only new fees by default.
    r = client.put(url, json={"payment_method": "cash"})
    assert r.get_json()["fees_changed"] == 0
    core.generate_monthly_fees("2026-03")
    assert [fee_of(a1, p)["payment_method"] for p in ("2026-01", "2026-02", "2026-03")] == \
        ["bank", "bank", "cash"]
    assert fee_of(a2, "2026-03")["payment_method"] == "bank"

    # On request the unpaid ones too — never the one that carries real money.
    assert client.put(url, json={"payment_method": "cash", "update_unpaid": True}
                      ).get_json()["fees_changed"] == 1
    assert [fee_of(a1, p)["payment_method"] for p in ("2026-01", "2026-02")] == ["bank", "cash"]
    assert fee_of(a2, "2026-02")["payment_method"] == "bank"

    apt = client.get(f"/api/apartments/{a1}/detail").get_json()["apartment"]
    assert apt["payment_method"] == "cash" and apt["verified_at"]
    # Editing the apartment does not reset it; an empty value clears it.
    client.put(f"/api/apartments/{a1}", json={"number": "1"})
    assert core.get_apartment(a1)["payment_method"] == "cash"
    client.put(url, json={"payment_method": ""})
    assert core.get_apartment(a1)["payment_method"] is None
    assert client.put(url, json={"payment_method": "gold"}).status_code == 400
    assert client.put("/api/apartments/999/payment-method",
                      json={"payment_method": "cash"}).status_code == 404


def test_transactions_between_two_dates(client):
    for date, amount, kind in (("2025-12-31", 1, "expense"), ("2026-01-01", 2, "expense"),
                               ("2026-03-31", 4, "expense"), ("2026-04-01", 8, "expense"),
                               ("2026-02-10", 16, "income")):
        core.add_transaction(kind, amount, date, None, "")
    q = "date_from=2026-01-01&date_to=2026-03-31"
    rows = client.get(f"/api/finance/transactions?{q}&type=expense").get_json()
    assert [t["amount"] for t in rows] == [4, 2]
    csv = client.get(f"/api/export/transactions.csv?{q}").data.decode("utf-8-sig")
    assert [x[:10] for x in csv.strip().split("\r\n")[1:]] == \
        ["2026-01-01", "2026-02-10", "2026-03-31"]
    # The month view is unchanged.
    assert len(client.get("/api/finance/transactions?period=2026-01").get_json()) == 1
    for bad in ("date_from=2026-01-01", "date_from=x&date_to=2026-01-01",
                "date_from=2026-02-01&date_to=2026-01-01"):
        assert client.get(f"/api/finance/transactions?{bad}").status_code == 400
        assert client.get(f"/api/export/transactions.csv?{bad}").status_code == 400
    assert client.get("/api/export/transactions.csv").status_code == 400


def test_csv_export_opens_in_bulgarian_excel(client, building):
    core.generate_monthly_fees("2026-01")
    r = client.get("/api/export/fees/2026-01.csv")
    assert r.status_code == 200
    text = r.data.decode("utf-8")
    assert text.startswith("﻿")                 # BOM → Excel reads Cyrillic
    lines = text.strip().split("\r\n")
    assert lines[0].split(";")[0].lstrip("﻿") == "Апартамент"
    assert "23,00" in lines[1]                       # decimal comma
    assert client.get("/api/export/fees/2026-13.csv").status_code == 400


def test_import_apartments(client):
    rows = [
        {"number": "1", "floor": 1, "area_m2": "65,5", "owner_name": "Иван Иванов",
         "owner_lives_here": True},
        {"number": "2"},
        {"number": "1"},                              # duplicate inside the file
    ]
    r = client.post("/api/apartments/import", json={"rows": rows}).get_json()
    assert r == {"created": 2, "skipped": ["1"]}
    apts = client.get("/api/apartments").get_json()
    assert [(a["number"], a["residents_count"]) for a in apts] == [("1", 1), ("2", 0)]
    assert apts[0]["area_m2"] == 65.5


def test_archive_flow_through_the_api(client, building):
    a1, _ = building
    core.generate_monthly_fees("2026-01")
    assert client.delete(f"/api/apartments/{a1}").get_json()["result"] == "archived"
    assert len(client.get("/api/apartments").get_json()) == 1
    assert len(client.get("/api/apartments?archived=1").get_json()) == 2
    client.post(f"/api/apartments/{a1}/restore")
    assert len(client.get("/api/apartments").get_json()) == 2


def test_delete_unpaid_fees_through_the_api(client, building):
    core.generate_monthly_fees("2026-05")
    r = client.delete("/api/finance/fees/2026-05").get_json()
    assert (r["deleted"], r["kept"], r["amount"]) == (2, 0, 38.0)
    assert client.get("/api/finance/fees/2026-05").get_json() == []
    assert client.delete("/api/finance/fees/2026-13").status_code == 400


def test_backups_api(client):
    name = client.post("/api/backups").get_json()["name"]
    assert name in [f["name"] for f in client.get("/api/backups").get_json()["files"]]
    assert client.get(f"/api/backups/{name}/download").status_code == 200
    assert client.get("/api/backups/..%2Fetazna.db/download").status_code == 404
    assert client.post(f"/api/backups/{name}/restore").status_code == 200


# ── History ───────────────────────────────────────────────────

def test_history_shows_local_time(client):
    """Stored in UTC; it was shown as stored — two or three hours behind."""
    core.create_apartment("1", 1, 50, 3.0, 0, "")
    conn = core.get_connection()
    conn.execute("UPDATE audit_log SET changed_at='2026-07-01 21:30:00'")
    conn.commit()
    conn.close()
    utc = datetime(2026, 7, 1, 21, 30, tzinfo=timezone.utc)
    row = client.get("/api/audit").get_json()["rows"][0]
    assert row["when"] == utc.astimezone().strftime("%d.%m.%Y %H:%M")


def test_history_is_newest_first_within_a_second(client):
    for n in ("1", "2", "3"):
        core.create_apartment(n, 1, 50, 3.0, 0, "")
    rows = client.get("/api/audit").get_json()["rows"]
    assert [r["subject"] for r in rows] == ["Ап. № 3", "Ап. № 2", "Ап. № 1"]


def test_history_is_readable(client, building):
    a1, _ = building
    core.save_owner(a1, "Мария Петрова", "7505051234", "0888 111 222", "", "", "")
    core.save_owner(a1, "Мария Петрова", "7505051234", "0877 333 444", "", "", "")
    core.generate_monthly_fees("2026-12")
    core.pay_fee(fee_of(a1, "2026-12")["id"], 23.5, "2026-12-27", "cash")
    cat = core.get_categories("expense")[0]
    fid = core.add_transaction("expense", 12500.0, "2026-12-01", cat["id"], "Ремонт")
    core.delete_transaction(fid)
    core.add_cash_transfer("2026-12-05", 40, "bank_to_cash")
    core.delete_category(cat["id"])
    rows = client.get("/api/audit").get_json()["rows"]

    def last(section, action):
        r = next(r for r in rows if (r["section"], r["action_label"]) == (section, action))
        return r["subject"], r["before"], r["after"]

    subject, before, after = last("Месечни такси", "Плащане")
    assert subject == "Ап. № 1, Декември 2026"
    assert "платено: 0,00 €" in before and "статус: очаква" in before
    assert after == "сума: 23,00 € · дата: 27.12.2026 · плащане: в брой · статус: платено"
    assert last("Месечни такси", "Генериране") == ("Декември 2026", "", "брой: 2")
    assert last("Собственици", "Промяна")[1] == \
        "име: Мария Петрова · ЕГН: *** · телефон: 0888 111 222"
    assert last("Финанси", "Добавяне")[2] == \
        "тип: разход · сума: 12\u00a0500,00 € · дата: 01.12.2026 · плащане: по банка"
    assert last("Финанси", "Изтриване")[0] == f"Разход — {cat['name']}"
    assert last("Каса ↔ банка", "Добавяне")[0] == "Банка → каса"
    assert last("Категории", "Изтриване") == (cat["name"], "", "")
    # Nothing of the technical form is left.
    shown = " ".join(r["subject"] + r["before"] + r["after"] for r in rows)
    for raw in ("=", "{", "None", "2026-12", "expense", "cash", "pending"):
        assert raw not in shown, raw


def test_history_survives_any_old_note(client):
    for old, new in (("{'id': 1, 'broken", "x=1"), ("amount=abc,date=", "свободен текст"),
                     (None, None), ("{'amount': None}", "apt_id=x,name=Иван"), ("[1]", "a,b=c")):
        core.database.audit("нещо_друго", 5, "OTHER", old_value=old, new_value=new)
        core.database.audit("monthly_fees", 5, "PAYMENT", old_value=old, new_value=new)
    r = client.get("/api/audit")
    assert r.status_code == 200 and r.get_json()["total"] == 10


def test_history_reads_every_kind_of_value(client):
    """The quick reader and Python's own must agree, whatever was typed."""
    from core.audit import _read_note
    for row in ({"id": 1, "number": "12А", "area_m2": 65.5, "notes": None, "floor": -1},
                {"notes": "д'Артанян", "number": "1"}, {"notes": 'той каза "да"', "floor": 0},
                {"notes": "ред 1\nред 2", "number": "\\"}, {"notes": "', 'floor': 5", "floor": 2},
                {"notes": "", "area_m2": 1e-07}, {"notes": "None"}, {}):
        assert _read_note(str(row)) == row


def test_history_search_looks_at_what_is_shown(client, building):
    a1, _ = building
    core.generate_monthly_fees("2026-12")
    core.pay_fee(fee_of(a1, "2026-12")["id"], 23.9, "2025-11-28", "cash")
    core.add_transaction("expense", 1250.5, "2026-12-01", None, "")
    # 600 newer rows: more than the page shows. The search must see past them.
    conn = core.get_connection()
    conn.executemany("INSERT INTO audit_log (table_name, action, new_value) VALUES (?,?,?)",
                     [("settings", "UPDATE", f"cash={i}.0,bank=0.0") for i in range(600)])
    conn.commit()
    conn.close()

    def find(q, **more):
        return client.get("/api/audit", query_string={"q": q, **more}).get_json()
    everything = find("")
    assert len(everything["rows"]) == 500 and everything["total"] > 600
    assert [r["section"] for r in find("Финанси")["rows"]] == ["Финанси"]
    assert find("1250,50")["total"] == find("1250.50")["total"] == 1
    assert find("ап. № 1 декември плащане")["total"] == 1
    assert find("28.11.2025 в брой")["total"] == 1
    assert find("плащане", table="finances")["total"] == 1
    assert find("няма такова нещо") == {**everything, "rows": [], "total": 0}


def test_ping_identifies_the_program(client):
    j = client.get("/api/ping").get_json()
    assert j["app"] == "es-menidzhar" and j["version"] == core.__version__


def test_apartment_list_carries_people_for_search(client):
    """The list search finds an apartment by anybody tied to it — owner or
    resident, current or former — so the list must carry their details."""
    apt = client.post("/api/apartments", json={"number": "5"}).get_json()["id"]
    client.post(f"/api/apartments/{apt}/owner",
                json={"full_name": "Мария Петрова", "egn": "7001011234",
                      "phone": "0888 111 222", "lives_here": True})
    rid = client.post("/api/residents",
                      json={"apt_id": apt, "full_name": "Иван Петров",
                            "egn": "9505054321", "phone": "+359 877 333 444"}
                      ).get_json()["id"]
    old = client.post("/api/residents", json={"apt_id": apt, "full_name": "Стар Наемател",
                                              "role": "tenant"}).get_json()["id"]
    core.update_resident(old, "Стар Наемател", None, None, None, "tenant", 0)  # moved out

    people = client.get("/api/apartments").get_json()[0]["people"]
    owners = [p for p in people if p["kind"] == "owner"]
    residents = [p for p in people if p["kind"] == "resident"]
    # The owner lives here, but is listed once — as the owner.
    assert [(p["name"], p["egn"], p["phone"]) for p in owners] == \
        [("Мария Петрова", "7001011234", "0888 111 222")]
    assert sorted(p["name"] for p in residents) == ["Иван Петров", "Стар Наемател"]
    assert next(p for p in residents if p["name"] == "Иван Петров")["egn"] == "9505054321"
    assert next(p for p in residents if p["name"] == "Стар Наемател")["active"] == 0
    assert rid
