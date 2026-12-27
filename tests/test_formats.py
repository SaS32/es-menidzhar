# How typed numbers are read and how amounts, dates and months are shown.
import pytest
from core import date_bg, money_bg, parse_number, period_bg, period_ranges


@pytest.mark.parametrize("typed, number", [
    ("1250", 1250), ("12,5", 12.5), ("12.50", 12.5), (",50", 0.5), ("0", 0), (" 7 ", 7),
    ("1 250,00", 1250), ("1\u00a0250,00", 1250), ("1\u202f250", 1250), ("12 500,5", 12500.5),
    ("1.250,00", 1250), ("1,250.00", 1250), ("1.250.000", 1250000), ("1,250,000.5", 1250000.5),
    ("1250,000", 1250), ("0,125", 0.125), ("2,5565", 2.5565),
    ("-5", -5), ("−5,50", -5.5), ("- 5", -5), ("+3", 3),
    ("12,50 €", 12.5), ("12,50€", 12.5), ("1 250,00 EUR", 1250), ("20 евро", 20),
    (12, 12), (12.5, 12.5), (-3, -3),
])
def test_read(typed, number):
    assert parse_number(typed, money=True) == number


@pytest.mark.parametrize("typed", [
    "", " ", "сто", "12,5O", "12 50", "1 25", "1,25,5", "1.250,", "5,", "1 250.000,00",
    "1,2.3", "12-5", "--5", "1e5", "nan", "inf", "Infinity", "100 лв", "€", "1..5",
    True, float("nan"), float("inf"),
])
def test_refuse(typed):
    with pytest.raises(ValueError) as e:
        parse_number(typed, money=True)
    assert "трябва да е число" in str(e.value)


def test_an_amount_with_two_meanings_is_not_guessed():
    for typed in ("1.250", "1,250", "-1.250", "1.250 €", "250.000"):
        with pytest.raises(ValueError, match="двусмислено"):
            parse_number(typed, money=True)
    # An area or ideal parts have no thousands — there it is a plain decimal.
    assert parse_number("1.250") == 1.25


def test_show():
    assert money_bg(1250) == "1250,00 €"
    assert money_bg(12500.5) == "12\u00a0500,50 €"
    assert money_bg(-1234567.891) == "-1\u00a0234\u00a0567,89 €"
    assert money_bg(None) == "0,00 €"
    assert date_bg("2026-12-07") == "07.12.2026"
    assert date_bg("2026-12-07 09:05:59") == date_bg("2026-12-07 09:05") == "07.12.2026 09:05"
    assert (date_bg("утре"), date_bg(None), date_bg("")) == ("утре", "", "")
    assert period_bg("2026-01") == "Януари 2026"
    assert (period_bg("2026-13"), period_bg(None)) == ("2026-13", "")


def test_months_in_a_row_become_a_range():
    assert period_ranges([]) == ""
    assert period_ranges(["2026-12"]) == "Декември 2026"
    assert period_ranges(["2026-10", "2026-11", "2026-12"]) == "Октомври – Декември 2026"
    assert period_ranges(["2025-12", "2026-01", "2026-02", "2026-05"]) == \
        "Декември 2025 – Февруари 2026, Май 2026"
