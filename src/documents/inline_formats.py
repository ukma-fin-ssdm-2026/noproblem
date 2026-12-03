"""Validation and serialization for plain-text inline formatting ranges."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

MAX_INLINE_FORMAT_RANGES = 20_000


class InlineFormatMark(str, Enum):
    BOLD = "bold"
    ITALIC = "italic"


@dataclass(frozen=True)
class InlineFormatRange:
    """A half-open range measured in Unicode code points."""

    start: int
    end: int
    mark: InlineFormatMark


def normalize_inline_formats(
    content: str, raw_ranges: object
) -> tuple[InlineFormatRange, ...]:
    """Validate ranges, merging overlapping or adjacent ranges per mark."""
    if not isinstance(content, str) or not isinstance(
        raw_ranges, list | tuple
    ):
        raise ValueError("Invalid inline formats.")
    if len(raw_ranges) > MAX_INLINE_FORMAT_RANGES:
        raise ValueError("Too many inline format ranges.")

    grouped: dict[InlineFormatMark, list[tuple[int, int]]] = {
        mark: [] for mark in InlineFormatMark
    }
    for raw_range in raw_ranges:
        if isinstance(raw_range, InlineFormatRange):
            start, end, raw_mark = (
                raw_range.start,
                raw_range.end,
                raw_range.mark,
            )
        elif isinstance(raw_range, dict) and set(raw_range) == {
            "start",
            "end",
            "mark",
        }:
            start = raw_range["start"]
            end = raw_range["end"]
            raw_mark = raw_range["mark"]
        else:
            raise ValueError("Invalid inline format range.")

        if (
            isinstance(start, bool)
            or not isinstance(start, int)
            or isinstance(end, bool)
            or not isinstance(end, int)
            or not isinstance(raw_mark, str)
        ):
            raise ValueError("Invalid inline format range.")
        try:
            mark = InlineFormatMark(raw_mark)
        except ValueError as error:
            raise ValueError("Unsupported inline format mark.") from error
        if start < 0 or end <= start or end > len(content):
            raise ValueError("Inline format range is outside the paragraph.")
        grouped[mark].append((start, end))

    normalized: list[InlineFormatRange] = []
    for mark, spans in grouped.items():
        spans.sort()
        merged: list[list[int]] = []
        for start, end in spans:
            if merged and start <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], end)
            else:
                merged.append([start, end])
        normalized.extend(
            InlineFormatRange(start, end, mark) for start, end in merged
        )
    return tuple(
        sorted(
            normalized,
            key=lambda item: (item.start, item.end, item.mark.value),
        )
    )


def serialize_inline_formats(
    ranges: tuple[InlineFormatRange, ...],
) -> list[dict[str, int | str]]:
    return [
        {"start": item.start, "end": item.end, "mark": item.mark.value}
        for item in ranges
    ]


# p.s. File was created by Copilot and reviewed by Olha Bidochka
