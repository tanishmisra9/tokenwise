"""Splits a task into sections. Used only after a whole answer was cut off for length."""
from __future__ import annotations

from tokenwise.backend.utils import extract_json_payload

MIN_SECTIONS, MAX_SECTIONS = 2, 6
MAX_OUTPUT_TOKENS = 5_000  # thinking counts toward this, so it is far above the plan's own length

PLANNER_SYSTEM = (
    "You are the Tokenwise planner. The answer to the user's task is too long for one reply, so it will be "
    f"written as {MIN_SECTIONS} to {MAX_SECTIONS} sections by separate calls and joined in order, with nothing "
    "added in between. Choose sections of similar length, each at most about 4,000 words, that together give the "
    "whole answer the task asks for, with no overlap and nothing left out. Do not write the answer. Return JSON "
    'only, with this shape: {"sections": ["what section 1 covers", "what section 2 covers"]}'
)
SECTION_SYSTEM = (
    "You are the Tokenwise section writer. You write one section of a longer answer. The sections are joined in "
    "order exactly as written, so they must read as one answer that follows every constraint and output format "
    "in the task. Write only your section, with no preamble or closing remarks about it."
)


def parse_sections(text: str) -> list[str]:
    try:
        payload = extract_json_payload(text)
    except ValueError as exc:
        raise ValueError("The plan was not readable.") from exc
    sections = payload.get("sections") if isinstance(payload, dict) else None
    if (
        not isinstance(sections, list)
        or not MIN_SECTIONS <= len(sections) <= MAX_SECTIONS
        or not all(isinstance(section, str) and section.strip() for section in sections)
    ):
        raise ValueError(f"The plan must list {MIN_SECTIONS} to {MAX_SECTIONS} sections.")
    return [section.strip() for section in sections]


def section_prompt(task: str, sections: list[str], written: list[str]) -> str:
    """The prompt for the section after the ones already `written`."""
    number = len(written) + 1
    outline = "\n".join(f"{i}. {section}" for i, section in enumerate(sections, start=1))
    so_far = "\n\n".join(written) or "Nothing yet. Yours is the first section."
    return (
        f"Task:\n{task}\n\nSections:\n{outline}\n\nWritten so far:\n{so_far}\n\n"
        f"Write section {number} of {len(sections)} now: {sections[number - 1]}"
    )
