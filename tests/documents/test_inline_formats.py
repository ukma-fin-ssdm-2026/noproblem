import pytest

from src.documents.inline_formats import (
    InlineFormatMark,
    InlineFormatRange,
    normalize_inline_formats,
)


def test_normalize_inline_formats_merges_and_orders_ranges() -> None:
    assert normalize_inline_formats(
        "abcdef",
        [
            {"start": 3, "end": 5, "mark": "bold"},
            {"start": 1, "end": 3, "mark": "bold"},
            {"start": 2, "end": 4, "mark": "italic"},
        ],
    ) == (
        InlineFormatRange(1, 5, InlineFormatMark.BOLD),
        InlineFormatRange(2, 4, InlineFormatMark.ITALIC),
    )


def test_inline_format_ranges_use_unicode_code_point_offsets() -> None:
    assert normalize_inline_formats(
        "Кіт 🐈",
        [{"start": 4, "end": 5, "mark": "italic"}],
    ) == (InlineFormatRange(4, 5, InlineFormatMark.ITALIC),)


@pytest.mark.parametrize(
    "ranges",
    [
        None,
        [{"start": True, "end": 1, "mark": "bold"}],
        [{"start": 0, "end": False, "mark": "bold"}],
        [{"start": 0, "end": 1, "mark": "underline"}],
        [{"start": 0, "end": 2, "mark": "bold"}],
        [{"start": 0, "end": 1, "mark": "bold", "html": "<b>"}],
    ],
)
def test_invalid_inline_format_ranges_are_rejected(ranges: object) -> None:
    with pytest.raises(ValueError):
        normalize_inline_formats("x", ranges)


# p.s. File was created by Copilot and reviewed by Olha Bidochka
