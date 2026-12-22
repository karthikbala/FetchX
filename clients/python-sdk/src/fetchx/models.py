"""Typed views of FetchX answers.

Each one keeps the JSON it was made from in ``.raw`` and also reads like that JSON
(``result["data"]``, ``result.get("error")``), so code written against the API guide keeps
working. Fields FetchX adds later are in ``.raw`` before they get a property here.
"""
from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass
from typing import Any, Dict, Generic, Iterator, List, Optional, TypeVar, Union

T = TypeVar("T")


class Model:
    """Base of every typed answer: attribute access for known fields, mapping access for all."""

    def __init__(self, raw: Optional[dict] = None):
        self.raw: dict = raw if isinstance(raw, dict) else {}

    def __getitem__(self, key: str) -> Any:
        return self.raw[key]

    def get(self, key: str, default: Any = None) -> Any:
        return self.raw.get(key, default)

    def __contains__(self, key: object) -> bool:
        return key in self.raw

    def to_dict(self) -> dict:
        return self.raw

    def __eq__(self, other: object) -> bool:
        return type(other) is type(self) and other.raw == self.raw  # type: ignore[attr-defined]

    __hash__ = None  # type: ignore[assignment]

    def __repr__(self) -> str:
        shown = ", ".join(f"{key}={value!r}" for key, value in self._repr_fields().items() if value is not None)
        return f"{type(self).__name__}({shown})"

    def _repr_fields(self) -> dict:
        return {}


def _model(cls, value):
    return cls(value) if isinstance(value, dict) else None


def _int(value) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else 0


# --------------------------------------------------------------------------- fetch results

class NextStep(Model):
    """``error.next``: what to do about a failed fetch."""

    @property
    def action(self) -> Optional[str]:
        """retry_after, retry_later, check_expect, use_auto, provide_credentials, check_url,
        raise_timeout, render_never, recover or refetch_previous."""
        return self.raw.get("action")

    @property
    def retry_with_new_key(self) -> bool:
        """True when the same request may succeed if sent again with a new idempotency_key
        (after retry_after_seconds). False: change it as ``action`` says first."""
        return bool(self.raw.get("retry_with_new_key"))

    @property
    def retry_after_seconds(self) -> Optional[int]:
        return self.raw.get("retry_after_seconds")

    @property
    def detail(self) -> str:
        return self.raw.get("detail") or ""

    @property
    def suggested_timeout_ms(self) -> Optional[int]:
        """With ``raise_timeout``: the ``timeout_ms`` to send next time, from this site's recent requests like it."""
        return self.raw.get("suggested_timeout_ms")

    def _repr_fields(self):
        return {"action": self.action, "retry_with_new_key": self.retry_with_new_key,
                "retry_after_seconds": self.retry_after_seconds}


class FetchFailure(Model):
    """``error`` on a failed fetch: ``code``, ``message`` and ``next``."""

    @property
    def code(self) -> str:
        return self.raw.get("code") or ""

    @property
    def message(self) -> str:
        return self.raw.get("message") or ""

    @property
    def retry_after_seconds(self) -> Optional[int]:
        return self.raw.get("retry_after_seconds")

    @property
    def next(self) -> NextStep:
        return NextStep(self.raw.get("next"))

    @property
    def details(self) -> dict:
        """``error.details``: for example ``action_index`` (action_failed), ``field`` (invalid_request), or for a
        timeout ``timeout_ms``, ``elapsed_ms`` and ``time_spent_ms``."""
        return dict(self.raw.get("details") or {})

    @property
    def time_spent_ms(self) -> Optional[Dict[str, int]]:
        """For a timeout: where the time went, in ms (``waiting``, ``browser_start``, ``home_page``, ``page``,
        ``captcha``, ``sign_in``, ``actions``, ``http``, ``other``); parts that took no time are left out."""
        spent = self.details.get("time_spent_ms")
        return dict(spent) if isinstance(spent, dict) else None

    def _repr_fields(self):
        return {"code": self.code, "next": self.next.action}


class Challenge(Model):
    """Walls (bot checks, blocks, rate limits) the request met, and how FetchX got past."""

    @property
    def vendor(self) -> Optional[str]:
        return self.raw.get("vendor")

    @property
    def walls(self) -> int:
        return _int(self.raw.get("walls"))

    @property
    def passed(self) -> bool:
        return bool(self.raw.get("passed"))

    @property
    def passed_by(self) -> Optional[str]:
        return self.raw.get("passed_by")

    def _repr_fields(self):
        return {"vendor": self.vendor, "walls": self.walls, "passed": self.passed}


class CreditBreakdown(Model):
    """How a success's price adds up: step + captcha + traffic + extract, capped at max."""

    @property
    def step(self) -> Optional[str]:
        """http, http_residential, browser or browser_residential."""
        return self.raw.get("step")

    @property
    def step_credits(self) -> int:
        return _int(self.raw.get("step_credits"))

    @property
    def captcha_credits(self) -> int:
        return _int(self.raw.get("captcha_credits"))

    @property
    def traffic_mb(self) -> float:
        return float(self.raw.get("traffic_mb") or 0)

    @property
    def traffic_credits(self) -> int:
        return _int(self.raw.get("traffic_credits"))

    @property
    def extract_credits(self) -> int:
        return _int(self.raw.get("extract_credits"))

    def _repr_fields(self):
        return {"step": self.step, "step_credits": self.step_credits}


class NextPage(Model):
    """``data.next_page``: how a page leads on. Open it with ``client.next(result)``."""

    @property
    def how(self) -> Optional[str]:
        """link, click or scroll."""
        return self.raw.get("how")

    @property
    def url(self) -> Optional[str]:
        return self.raw.get("url")

    def _repr_fields(self):
        return {"how": self.how, "url": self.url}


class PageInfo(Model):
    """``data.page``: where this page sits in a list read page by page."""

    @property
    def number(self) -> int:
        return _int(self.raw.get("number")) or 1

    @property
    def previous_id(self) -> Optional[str]:
        return self.raw.get("previous_id")

    @property
    def screens(self) -> int:
        return _int(self.raw.get("screens"))

    @property
    def end(self) -> Optional[bool]:
        return self.raw.get("end")

    def _repr_fields(self):
        return {"number": self.number, "screens": self.screens, "end": self.end}


class FetchResult(Model):
    """A FetchX request: ``succeeded``, ``failed`` or ``pending``.

    ``body`` and ``content`` hold the site's response body when the request asked for it
    (``formats`` with ``body``, the default) or the call passed ``want_body=True``.

    ``FetchResult(raw, content)`` builds one by hand, for example from a cache or a test.
    ``content`` may be bytes or text; text is kept as ``body`` and encoded as UTF-8 for ``content``.
    """

    def __init__(self, raw: Optional[dict] = None, content: Union[bytes, str, None] = None,
                 content_type: Optional[str] = None):
        super().__init__(raw)
        self._content_type = content_type
        self._text: Optional[str] = None
        if isinstance(content, str):
            self._text, content = content, content.encode("utf-8")
        self._content = content if content is not None else _inline_body(self.data)

    def with_content(self, content: Optional[bytes], content_type: Optional[str] = None) -> FetchResult:
        return FetchResult(self.raw, content, content_type)

    # -- the request
    @property
    def id(self) -> str:
        return self.raw.get("id") or ""

    @property
    def request_id(self) -> Optional[str]:
        """FetchX's id for the HTTP call that returned this result (``req_...``, also the X-Request-Id header),
        on failed results too. Each call has its own: a poll's differs from the POST's. Quote it with ``id``
        when asking about a request. None on results built by hand or delivered by webhook."""
        value = self.raw.get("request_id")
        return value if isinstance(value, str) else None

    @property
    def status(self) -> str:
        """pending, succeeded or failed."""
        return self.raw.get("status") or ""

    @property
    def ok(self) -> bool:
        return self.status == "succeeded"

    succeeded = ok

    @property
    def failed(self) -> bool:
        return self.status == "failed"

    @property
    def pending(self) -> bool:
        return self.status == "pending"

    @property
    def url(self) -> str:
        return self.raw.get("url") or ""

    @property
    def idempotency_key(self) -> Optional[str]:
        return self.raw.get("idempotency_key")

    @property
    def tags(self) -> List[str]:
        return list(self.raw.get("tags") or [])

    @property
    def created_at(self) -> Optional[str]:
        return self.raw.get("created_at")

    @property
    def finished_at(self) -> Optional[str]:
        return self.raw.get("finished_at")

    @property
    def page_status(self) -> Optional[str]:
        """content, not_found, empty, challenge or error (None while pending)."""
        return self.raw.get("page_status")

    @property
    def batch(self) -> Optional[dict]:
        """``{"id", "index"}`` when this request is a batch item."""
        return self.raw.get("batch")

    # -- what the site answered
    @property
    def data(self) -> dict:
        return self.raw.get("data") or {}

    @property
    def source_status(self) -> Optional[int]:
        """The site's HTTP status."""
        return self.data.get("status_code")

    @property
    def final_url(self) -> str:
        return self.data.get("final_url") or self.url

    @property
    def content_type(self) -> str:
        return (self.data.get("content_type") or self._content_type or "").lower()

    @property
    def body_bytes(self) -> int:
        """Size of the site's body in bytes (the body itself is ``content``)."""
        return _int(self.data.get("body_bytes"))

    @property
    def headers(self) -> Dict[str, str]:
        return self.data.get("headers") or {}

    @property
    def cookies(self) -> List[dict]:
        """Cookies the site set: ``name``, ``value``, ``domain``, ``path``, ``expires`` and, over HTTP, the ``hop``
        that set it (0 for the first response)."""
        return self.data.get("cookies") or []

    @property
    def redirects(self) -> List[dict]:
        """Over HTTP: the redirects followed (``url``, ``status_code``, ``location``, ``set_cookie_names``)."""
        return list(self.data.get("redirects") or [])

    @property
    def location(self) -> Optional[str]:
        """With ``redirect="manual"``: where the redirect that answered points."""
        return self.data.get("location")

    @property
    def raw_headers(self) -> List[List[str]]:
        """With ``all_headers=True``: the response's headers as ``[name, value]`` pairs, as sent."""
        return [list(pair) for pair in self.data.get("raw_headers") or []]

    @property
    def actions(self) -> List[dict]:
        """With ``actions``: one result per action, in order (``index``, ``type``, ``status`` ok, failed or
        skipped, ``ms``, and ``value``, ``error`` or ``response`` when the action has one). An action that started a
        new page has ``navigation`` (``url``, ``status``, ``state`` loaded, loading or failed, ``ms``), and one that
        led to a bot wall has ``wall`` (``challenge``, ``outcome`` cleared, solved or stayed, ``ms``)."""
        return list(self.data.get("actions") or [])

    @property
    def action_values(self) -> List[Any]:
        """What each ``evaluate`` action returned, in order (the other actions are left out)."""
        return [entry.get("value") for entry in self.actions if entry.get("type") == "evaluate"]

    @property
    def failed_action(self) -> Optional[dict]:
        """With ``action_failed``: the result of the action that failed (its ``error`` says why)."""
        error = self.raw.get("error") or {}
        index = (error.get("details") or {}).get("action_index")
        actions = self.actions
        return actions[index] if isinstance(index, int) and 0 <= index < len(actions) else None

    @property
    def blocked_requests(self) -> List[dict]:
        """With ``allow_hosts``: what was refused for being off the list (``origin``, ``type``, ``action_index``)."""
        return list(self.data.get("blocked_requests") or [])

    @property
    def challenge_hosts(self) -> List[str]:
        """With ``allow_hosts``: the captcha widgets' and bot checks' own hosts the page reached although they are
        off the list (never with your secrets)."""
        return list(self.data.get("challenge_hosts") or [])

    @property
    def passive_offlist_hosts(self) -> List[str]:
        """With ``allow_passive_subresources``: the origins off the list the page loaded scripts, styles, fonts or
        images from."""
        return list(self.data.get("passive_offlist_hosts") or [])

    @property
    def rendered(self) -> bool:
        return bool(self.data.get("rendered"))

    @property
    def content_expired(self) -> bool:
        return bool(self.data.get("content_expired"))

    @property
    def content(self) -> Optional[bytes]:
        """The body exactly as received, when it was asked for."""
        return self._content

    @property
    def body(self) -> Optional[str]:
        """The body as text (binary bodies decoded with replacement characters)."""
        if self._text is not None:
            return self._text
        if self._content is None:
            return None
        return self._content.decode(_charset(self.content_type), "replace")

    @property
    def markdown(self) -> Optional[str]:
        return self.data.get("markdown")

    @property
    def text(self) -> Optional[str]:
        """``formats: text``: the page's readable text (not the raw body; see ``body``)."""
        return self.data.get("text")

    @property
    def links(self) -> List[dict]:
        return self.data.get("links") or []

    @property
    def metadata(self) -> dict:
        return self.data.get("metadata") or {}

    @property
    def skeleton(self) -> Optional[dict]:
        """``formats: skeleton``: the shape of a JSON body (``root``, ``fields`` with ``path``, ``type``, ``seen`` and
        ``items``, a ``sample`` with one element per array, ``truncated``), or None when the body is not JSON."""
        return self.data.get("skeleton")

    @property
    def extract(self) -> Any:
        return self.data.get("extract")

    @property
    def extract_report(self) -> Optional[dict]:
        return self.data.get("extract_report")

    @property
    def network(self) -> Optional[dict]:
        """For a request made with ``capture``: calls captured and dropped, and where to read them."""
        return self.raw.get("network")

    @property
    def screenshot(self) -> Optional[bytes]:
        """``formats: screenshot``: the JPEG, decoded."""
        value = self.data.get("screenshot")
        return _b64(value) if isinstance(value, str) else None

    @property
    def page(self) -> Optional[PageInfo]:
        return _model(PageInfo, self.data.get("page"))

    @property
    def next_page(self) -> Optional[NextPage]:
        return _model(NextPage, self.data.get("next_page"))

    @property
    def has_next_page(self) -> bool:
        return self.ok and self.next_page is not None

    # -- failures
    @property
    def error(self) -> Optional[FetchFailure]:
        return _model(FetchFailure, self.raw.get("error"))

    @property
    def error_code(self) -> Optional[str]:
        error = self.error
        return error.code if error else None

    @property
    def next_action(self) -> Optional[str]:
        error = self.error
        return error.next.action if error else None

    @property
    def retry_with_new_key(self) -> bool:
        error = self.error
        return bool(error and error.next.retry_with_new_key)

    @property
    def retry_after_seconds(self) -> Optional[int]:
        error = self.error
        if not error:
            return None
        after = error.next.retry_after_seconds
        return after if after is not None else error.retry_after_seconds

    @property
    def challenge(self) -> Optional[Challenge]:
        return _model(Challenge, self.raw.get("challenge"))

    def raise_for_status(self) -> FetchResult:
        """Raise ``FetchFailed`` unless the request succeeded; returns the result otherwise."""
        if not self.ok:
            from .errors import FetchFailed
            raise FetchFailed(self)
        return self

    # -- cost and route
    @property
    def credits(self) -> int:
        """Credits charged (0 unless it succeeded)."""
        return _int((self.raw.get("credits") or {}).get("charged"))

    @property
    def credits_max(self) -> Optional[int]:
        """The most this request could have cost."""
        return (self.raw.get("credits") or {}).get("max")

    @property
    def balance(self) -> Optional[int]:
        """The balance of the project's workspace as this answer was made (None when unmetered)."""
        return (self.raw.get("credits") or {}).get("balance")

    @property
    def breakdown(self) -> Optional[CreditBreakdown]:
        return _model(CreditBreakdown, (self.raw.get("credits") or {}).get("breakdown"))

    @property
    def step(self) -> Optional[str]:
        """The step that got the data: http, http_residential, browser or browser_residential."""
        breakdown = self.breakdown
        return breakdown.step if breakdown else None

    @property
    def attempts(self) -> List[dict]:
        return list(self.raw.get("attempts") or [])

    @property
    def warnings(self) -> List[dict]:
        """Things worth changing about a request that still worked (``code``, ``message``): ``timeout_tight`` means
        it came close to its ``timeout_ms``; send ``suggested_timeout_ms`` or more next time. Empty when there are none."""
        return list(self.raw.get("warnings") or [])

    @property
    def last_attempt(self) -> dict:
        attempts = self.attempts
        return attempts[-1] if attempts else {}

    @property
    def skipped(self) -> List[dict]:
        return list(self.raw.get("skipped") or [])

    @property
    def fixes(self) -> List[str]:
        return list(self.raw.get("fixes") or [])

    def summary(self) -> dict:
        """A compact, log-friendly view: ids, outcome, cost, route and what to do next."""
        error = self.error
        attempt = self.last_attempt
        return {key: value for key, value in {
            "fetchx_id": self.id, "request_id": self.request_id, "status": self.status, "page_status": self.page_status,
            "source_status": self.source_status, "content_type": self.content_type or None,
            "bytes": self.body_bytes, "credits": self.credits, "step": self.step,
            "rendered": self.rendered, "final_url": self.final_url,
            "challenge_vendor": self.challenge.vendor if self.challenge else None,
            "error_code": error.code if error else None, "next_action": error.next.action if error else None,
            "retry_with_new_key": error.next.retry_with_new_key if error else None,
            "suggested_timeout_ms": error.next.suggested_timeout_ms if error else None,
            "warnings": [warning.get("code") for warning in self.warnings if isinstance(warning, dict)],
            "route": {key: attempt.get(key) for key in ("transport", "class", "country")} if attempt else None,
        }.items() if value not in (None, "", [])}

    def _repr_fields(self):
        return {"id": self.id, "status": self.status, "page_status": self.page_status,
                "url": self.url, "credits": self.credits, "error": self.error_code}


class FetchSummary(Model):
    """A request as ``GET /v1/fetch`` lists it. Read the whole result with ``client.get(summary.id)``."""

    @property
    def id(self) -> str:
        return self.raw.get("id") or ""

    @property
    def status(self) -> str:
        return self.raw.get("status") or ""

    @property
    def ok(self) -> bool:
        return self.status == "succeeded"

    @property
    def failed(self) -> bool:
        return self.status == "failed"

    @property
    def pending(self) -> bool:
        return self.status == "pending"

    @property
    def url(self) -> str:
        return self.raw.get("url") or ""

    @property
    def created_at(self) -> Optional[str]:
        return self.raw.get("created_at")

    @property
    def credits(self) -> int:
        return _int((self.raw.get("credits") or {}).get("charged"))

    @property
    def error_code(self) -> Optional[str]:
        return self.raw.get("error_code")

    @property
    def tags(self) -> List[str]:
        return list(self.raw.get("tags") or [])

    @property
    def idempotency_key(self) -> Optional[str]:
        return self.raw.get("idempotency_key")

    def _repr_fields(self):
        return {"id": self.id, "status": self.status, "url": self.url, "credits": self.credits,
                "error": self.error_code}


def _inline_body(data: dict) -> Optional[bytes]:
    body = data.get("body")
    if not isinstance(body, str):
        return None
    if data.get("body_encoding") == "base64":
        return _b64(body)
    return body.encode("utf-8")


def _b64(value: str) -> Optional[bytes]:
    try:
        return base64.b64decode(value)
    except (binascii.Error, ValueError):
        return None


def _charset(content_type: Optional[str]) -> str:
    for part in (content_type or "").split(";")[1:]:
        name, _, value = part.strip().partition("=")
        if name.lower() == "charset" and value:
            charset = value.strip().strip('"')
            try:
                "".encode(charset)
                return charset
            except LookupError:
                break
    return "utf-8"


# --------------------------------------------------------------------------- other answers

class Content:
    """A stored body or screenshot: ``data`` (bytes), ``content_type`` and ``text``.

    Also reads like the older client's dict: ``content["body"]``, ``content["content_type"]``.
    """

    def __init__(self, data: bytes, content_type: Optional[str] = None):
        self.data = data
        self.content_type = content_type

    @property
    def text(self) -> str:
        return self.data.decode(_charset(self.content_type), "replace")

    def __getitem__(self, key: str) -> Any:
        if key == "body":
            return self.data
        if key == "content_type":
            return self.content_type
        raise KeyError(key)

    def __eq__(self, other: object) -> bool:
        return isinstance(other, Content) and (other.data, other.content_type) == (self.data, self.content_type)

    __hash__ = None  # type: ignore[assignment]

    def __len__(self) -> int:
        return len(self.data)

    def __repr__(self) -> str:
        return f"Content({len(self.data)} bytes, content_type={self.content_type!r})"


class ListPage(Model, Generic[T]):
    """One page of a list: ``items`` and ``next_cursor`` (None on the last page)."""

    def __init__(self, raw: Optional[dict], items: List[T]):
        super().__init__(raw)
        self.items = items

    @property
    def next_cursor(self) -> Optional[str]:
        return self.raw.get("next_cursor")

    def __iter__(self) -> Iterator[T]:
        return iter(self.items)

    def __len__(self) -> int:
        return len(self.items)

    def _repr_fields(self):
        return {"items": len(self.items), "next_cursor": self.next_cursor}


class Batch(Model):
    """A batch: ``status`` running, paused, finished or canceled; ``items`` counts by status."""

    @property
    def id(self) -> str:
        return self.raw.get("id") or ""

    @property
    def status(self) -> str:
        return self.raw.get("status") or ""

    @property
    def paused_reason(self) -> Optional[str]:
        return self.raw.get("paused_reason")

    @property
    def idempotency_key(self) -> Optional[str]:
        return self.raw.get("idempotency_key")

    @property
    def tags(self) -> List[str]:
        return list(self.raw.get("tags") or [])

    @property
    def items(self) -> Dict[str, int]:
        """Item counts: total, queued, running, succeeded, failed, canceled."""
        return dict(self.raw.get("items") or {})

    @property
    def total(self) -> int:
        return _int(self.items.get("total"))

    @property
    def credits(self) -> int:
        """Credits charged so far (only successful items are charged)."""
        return _int((self.raw.get("credits") or {}).get("charged"))

    @property
    def created_at(self) -> Optional[str]:
        return self.raw.get("created_at")

    @property
    def finished_at(self) -> Optional[str]:
        return self.raw.get("finished_at")

    @property
    def canceled_at(self) -> Optional[str]:
        return self.raw.get("canceled_at")

    @property
    def webhook(self) -> bool:
        return bool(self.raw.get("webhook"))

    @property
    def done(self) -> bool:
        """True once nothing in the batch can change: every item finished, or it was canceled
        with nothing running."""
        return self.finished_at is not None or self.status == "finished"

    def _repr_fields(self):
        return {"id": self.id, "status": self.status, "items": self.items or None, "credits": self.credits}


class BatchItem(Model):
    """One item of a batch, with its result once it has finished."""

    def __init__(self, raw: Optional[dict] = None, result: Optional[FetchResult] = None):
        super().__init__(raw)
        if result is None:
            result = _model(FetchResult, self.raw.get("result"))
        self.result: Optional[FetchResult] = result

    @property
    def index(self) -> int:
        return _int(self.raw.get("index"))

    @property
    def url(self) -> str:
        return self.raw.get("url") or ""

    @property
    def status(self) -> str:
        """queued, running, succeeded, failed or canceled."""
        return self.raw.get("status") or ""

    @property
    def ok(self) -> bool:
        return self.status == "succeeded"

    @property
    def request_id(self) -> Optional[str]:
        return self.raw.get("request_id")

    @property
    def credits(self) -> int:
        return _int((self.raw.get("credits") or {}).get("charged"))

    @property
    def error(self) -> Optional[Model]:
        """Why the item failed without starting (refused before anything was sent; not charged).
        A fetch that ran and failed has its error in ``result.error``."""
        return _model(Model, self.raw.get("error"))

    @property
    def error_code(self) -> Optional[str]:
        if self.error is not None:
            return self.error.get("code")
        return self.result.error_code if self.result else None

    @property
    def started_at(self) -> Optional[str]:
        return self.raw.get("started_at")

    @property
    def finished_at(self) -> Optional[str]:
        return self.raw.get("finished_at")

    def _repr_fields(self):
        return {"index": self.index, "status": self.status, "url": self.url, "credits": self.credits}


class EstimateCredits(Model):
    @property
    def expected(self) -> int:
        """typical times the share of requests that usually succeed (failures are free)."""
        return _int(self.raw.get("expected"))

    @property
    def typical(self) -> int:
        return _int(self.raw.get("typical"))

    @property
    def high(self) -> int:
        return _int(self.raw.get("high"))

    @property
    def hold(self) -> Optional[int]:
        return self.raw.get("hold")

    def _repr_fields(self):
        return {"expected": self.expected, "typical": self.typical, "high": self.high}


class Estimate(Model):
    """What a request or a batch would cost and take. Nothing was sent or reserved."""

    @property
    def kind(self) -> str:
        return self.raw.get("kind") or ""

    @property
    def requests(self) -> int:
        return _int(self.raw.get("requests"))

    @property
    def estimated(self) -> int:
        return _int(self.raw.get("estimated"))

    @property
    def credits(self) -> EstimateCredits:
        return EstimateCredits(self.raw.get("credits"))

    @property
    def seconds(self) -> dict:
        return self.raw.get("seconds") or {}

    @property
    def covers_expected(self) -> bool:
        return bool((self.raw.get("balance") or {}).get("covers_expected"))

    @property
    def covers_high(self) -> bool:
        return bool((self.raw.get("balance") or {}).get("covers_high"))

    @property
    def items(self) -> List[dict]:
        return list(self.raw.get("items") or [])

    @property
    def notes(self) -> List[dict]:
        return list(self.raw.get("notes") or [])

    def _repr_fields(self):
        return {"kind": self.kind, "requests": self.requests, "credits": self.credits}


class NetworkPage(Model):
    """A page of ``GET /v1/fetch/{id}/network``: ``items`` (one dict per call), ``next_cursor`` and ``network``."""

    @property
    def items(self) -> List[dict]:
        return list(self.raw.get("items") or [])

    @property
    def next_cursor(self) -> Optional[str]:
        return self.raw.get("next_cursor")

    @property
    def network(self) -> dict:
        return self.raw.get("network") or {}

    def __iter__(self) -> Iterator[dict]:
        return iter(self.items)

    def __len__(self) -> int:
        return len(self.items)

    def _repr_fields(self):
        return {"items": len(self.items), "next_cursor": self.next_cursor}


class NetworkCall(Model):
    """One recorded call in full: ``request`` and ``response`` (None when no response came)."""

    @property
    def index(self) -> int:
        return _int(self.raw.get("index"))

    @property
    def request(self) -> dict:
        return self.raw.get("request") or {}

    @property
    def response(self) -> Optional[dict]:
        return self.raw.get("response")

    @property
    def url(self) -> str:
        return self.request.get("url") or ""

    @property
    def body(self) -> Optional[str]:
        """The response body when it is inline: text, or base64 for a binary body (see ``response["body_encoding"]``)."""
        return (self.response or {}).get("body")

    def _repr_fields(self):
        return {"index": self.index, "url": self.url, "status": (self.response or {}).get("status")}


class KeyRevoked(Model):
    """``DELETE /v1/me``: the calling key revoked itself; its next call is refused (401). When the answer was lost
    and the resend was refused because the key was already revoked, ``revoked`` is True and ``key_id`` and
    ``revoked_at`` are None."""

    @property
    def revoked(self) -> bool:
        return bool(self.raw.get("revoked"))

    @property
    def key_id(self) -> Optional[str]:
        return self.raw.get("key_id")

    @property
    def revoked_at(self) -> Optional[str]:
        """When it was revoked (None after a lost answer, see the class)."""
        return self.raw.get("revoked_at")

    def _repr_fields(self):
        return {"key_id": self.key_id, "revoked_at": self.revoked_at}


class Me(Model):
    """``GET /v1/me``: the workspace, project and API key making the call."""

    @property
    def workspace_id(self) -> Optional[str]:
        """The workspace whose credits the project spends (None when unmetered, or from a server older than API 1.21)."""
        return self.raw.get("workspace_id")

    @property
    def project_id(self) -> str:
        return self.raw.get("project_id") or ""

    @property
    def key_id(self) -> Optional[str]:
        return self.raw.get("key_id")

    @property
    def key_name(self) -> Optional[str]:
        return self.raw.get("key_name")

    @property
    def key_prefix(self) -> Optional[str]:
        return self.raw.get("key_prefix")

    @property
    def scopes(self) -> List[str]:
        return list(self.raw.get("scopes") or [])

    @property
    def limits(self) -> dict:
        """The key's own limits, set in the console: ``credits_per_day`` and ``credits_per_month`` (each
        ``limit``, ``used``, ``remaining`` and ``resets_at``, or None) and ``expires_at`` (or None)."""
        return dict(self.raw.get("limits") or {"credits_per_day": None, "credits_per_month": None, "expires_at": None})

    @property
    def concurrency(self) -> dict:
        """The project's concurrency limit: ``requests`` with ``limit`` (requests that may run at once, of any kind)
        and ``running`` (running now). Empty from a server older than API 1.13."""
        return dict(self.raw.get("concurrency") or {})

    @property
    def features(self) -> List[str]:
        """What the server supports, by feature id (API 1.13 and later; empty before)."""
        return list(self.raw.get("features") or [])

    def supports(self, feature: str) -> bool:
        """Whether the server lists ``feature`` in ``features``, e.g. ``me.supports("usd")``."""
        return feature in self.features

    def _repr_fields(self):
        return {"project_id": self.project_id, "key_prefix": self.key_prefix, "scopes": self.scopes}


class Login(Model):
    """``/v1/logins``: a saved site login. FetchX signs in with it when a page on its site asks. The password
    is never returned, and the username only masked."""

    @property
    def id(self) -> str:
        return self.raw.get("id") or ""

    @property
    def site(self) -> str:
        """The host FetchX types it on (and its subdomains), over https."""
        return self.raw.get("site") or ""

    @property
    def other_sites(self) -> List[str]:
        """More hosts FetchX types it on, for a sign-in that goes on to another domain (API 1.34 and later;
        empty before)."""
        return list(self.raw.get("other_sites") or [])

    @property
    def name(self) -> Optional[str]:
        return self.raw.get("name")

    @property
    def username(self) -> str:
        """Masked: ``ab*****@example.com``."""
        return self.raw.get("username") or ""

    @property
    def status(self) -> str:
        """``new``, ``signed_in``, ``signed_out`` (taken before, no session now: the next request that
        needs one signs in), ``rejected`` or ``code_required``. FetchX does not type a rejected or
        code_required login again until it is updated."""
        return self.raw.get("status") or ""

    @property
    def signed_in(self) -> bool:
        """Whether FetchX holds a signed-in session for it."""
        return self.raw.get("signed_in") is True

    @property
    def usable(self) -> bool:
        """Whether FetchX will sign in with it: not rejected, and not waiting for a one-time code."""
        return self.status not in ("rejected", "code_required", "")

    @property
    def unclear_sign_ins(self) -> int:
        """Sign-ins in a row with no clear answer; at 3 the login is set aside as rejected."""
        value = self.raw.get("unclear_sign_ins")
        return value if isinstance(value, int) else 0

    @property
    def last_sign_in(self) -> Optional[dict]:
        """``{"at", "outcome", "message"}`` (outcome ``passed``, ``rejected``, ``code_required``,
        ``failed``, ``not_sent`` or ``unanswered``; message: what the site's sign-in page said when it
        did not pass, or None), or None."""
        value = self.raw.get("last_sign_in")
        return dict(value) if isinstance(value, dict) else None

    def _repr_fields(self):
        return {"id": self.id, "site": self.site, "status": self.status}


class BrowserSession(Model):
    """``/v1/browser-sessions``: a browser (Camoufox) you drive yourself with Playwright, held to
    ``allow_hosts``. Connect with ``playwright.firefox.connect(session.ws_url, headers={"Authorization":
    "Bearer fxk_..."})`` using the Playwright release in ``playwright_version``, and drive
    ``browser.contexts[0]``. Billed once, when it ends; a receipt once it has."""

    @property
    def id(self) -> str:
        return self.raw.get("id") or ""

    @property
    def status(self) -> str:
        """``starting``, ``open`` or ``closed``."""
        return self.raw.get("status") or ""

    @property
    def open(self) -> bool:
        return self.status == "open"

    @property
    def closed(self) -> bool:
        return self.status == "closed"

    @property
    def ws_url(self) -> str:
        """Where Playwright connects, with your API key in the Authorization header."""
        return self.raw.get("ws_url") or ""

    @property
    def idempotency_key(self) -> Optional[str]:
        return self.raw.get("idempotency_key")

    @property
    def playwright_version(self) -> Optional[str]:
        """The Playwright release the session runs; use a client of the same major.minor."""
        value = self.raw.get("playwright")
        return value.get("version") if isinstance(value, dict) else None

    @property
    def expires_at(self) -> Optional[str]:
        return self.raw.get("expires_at")

    @property
    def close_reason(self) -> Optional[str]:
        """``client``, ``ttl``, ``idle``, ``disconnect``, ``traffic_limit`` or ``error``, once closed."""
        return self.raw.get("close_reason")

    @property
    def error(self) -> Optional[str]:
        """Why the browser failed (close_reason ``error``); such a session costs nothing."""
        return self.raw.get("error")

    @property
    def blocked_requests(self) -> List[dict]:
        """Requests and connections to hosts off ``allow_hosts`` that FetchX refused: ``{"origin", "type"}``."""
        return [dict(item) for item in self.raw.get("blocked_requests") or [] if isinstance(item, dict)]

    @property
    def secrets_used(self) -> List[str]:
        return list(self.raw.get("secrets_used") or [])

    @property
    def secret_egress(self) -> List[str]:
        """Secrets a page tried to send to another origin (FetchX stopped those requests)."""
        return list(self.raw.get("secret_egress") or [])

    @property
    def credits_charged(self) -> int:
        credits = self.raw.get("credits")
        return int(credits.get("charged") or 0) if isinstance(credits, dict) else 0

    def _repr_fields(self):
        return {"id": self.id, "status": self.status, "close_reason": self.close_reason}


class Feedback(Model):
    """``POST /v1/feedback`` and ``GET /v1/feedback/{id}``: a report about how FetchX handled a page, and where it stands."""

    @property
    def id(self) -> str:
        return self.raw.get("id") or ""

    @property
    def kind(self) -> str:
        """``blocked_via_fetchx_ok_from_home``, ``wrong_content``, ``extract_wrong`` or ``other``."""
        return self.raw.get("kind") or ""

    @property
    def fetch_id(self) -> Optional[str]:
        return self.raw.get("fetch_id")

    @property
    def url(self) -> str:
        return self.raw.get("url") or ""

    @property
    def status(self) -> str:
        """``received``, ``reviewing``, ``resolved`` or ``dismissed``."""
        return self.raw.get("status") or ""

    @property
    def reply(self) -> Optional[str]:
        """FetchX staff's answer, when there is one."""
        return self.raw.get("reply")

    @property
    def open(self) -> bool:
        """Not resolved or dismissed yet."""
        return self.status in ("received", "reviewing")

    def _repr_fields(self):
        return {"id": self.id, "kind": self.kind, "status": self.status}


class Balance(Model):
    """The credits the project can spend: its workspace's balance, shared by every project of the workspace."""

    @property
    def workspace_id(self) -> Optional[str]:
        """The workspace this balance belongs to (None when unmetered, or from a server older than API 1.21)."""
        return self.raw.get("workspace_id")

    @property
    def credits(self) -> Optional[int]:
        """Available now (None for an unmetered project)."""
        return self.raw.get("credits")

    @property
    def reserved(self) -> int:
        return _int(self.raw.get("reserved"))

    @property
    def trial(self) -> int:
        return _int(self.raw.get("trial"))

    @property
    def purchased(self) -> int:
        return _int(self.raw.get("purchased"))

    @property
    def payment_hold(self) -> bool:
        return bool(self.raw.get("payment_hold"))

    @property
    def usd_per_credit(self) -> Optional[float]:
        """What one credit costs in USD: the list price of the pack the workspace bought last, or of the smallest
        pack (None for an unmetered project, or from a server older than API 1.13)."""
        return self.raw.get("usd_per_credit")

    def _repr_fields(self):
        return {"credits": self.credits, "reserved": self.reserved}


class Usage(Model):
    @property
    def balance(self) -> Optional[dict]:
        return self.raw.get("balance")

    @property
    def period(self) -> dict:
        return self.raw.get("period") or {}

    @property
    def used(self) -> dict:
        return self.raw.get("used") or {}

    @property
    def credits_used(self) -> int:
        return _int(self.used.get("credits"))

    @property
    def by_step(self) -> List[dict]:
        return list(self.raw.get("by_step") or [])

    @property
    def daily(self) -> List[dict]:
        return list(self.raw.get("daily") or [])

    @property
    def key_id(self) -> Optional[str]:
        """The API key the usage is for, or None for the whole project."""
        return self.raw.get("key_id")

    @property
    def key_ids(self) -> Optional[List[str]]:
        """With ``key_id``: that key and the keys it was rotated from or to, whose requests are counted."""
        value = self.raw.get("key_ids")
        return list(value) if isinstance(value, list) else None

    def _repr_fields(self):
        return {"credits_used": self.credits_used}


class Prices(Model):
    """``GET /v1/prices``: FetchX's price table in credits, and the trial credits a new account gets."""

    @property
    def steps(self) -> Dict[str, dict]:
        """``http``, ``http_residential``, ``browser`` and ``browser_residential``, cheapest first: each with
        ``credits`` (the price of a successful request that step got), ``residential``, ``browser``,
        ``route_classes`` and ``included_mb`` (residential traffic in the price, or None)."""
        return dict(self.raw.get("steps") or {})

    def step(self, name: str) -> Optional[int]:
        """The credits a successful request on one step costs, e.g. ``prices.step("browser_residential")``."""
        return (self.steps.get(name) or {}).get("credits")

    @property
    def captcha(self) -> Optional[int]:
        """Added for each captcha solved on a browser step that succeeded."""
        return (self.raw.get("captcha") or {}).get("credits")

    @property
    def credits_per_mb(self) -> Optional[int]:
        """Added per started MB of residential traffic past a step's ``included_mb``."""
        return (self.raw.get("traffic") or {}).get("credits_per_mb")

    @property
    def extract(self) -> dict:
        """``credits`` per started ``unit_tokens`` of page text read, up to ``max_tokens`` and ``max_credits``."""
        return dict(self.raw.get("extract") or {})

    @property
    def packs(self) -> List[dict]:
        """The credit packs on sale, smallest first: ``credits``, ``usd``, ``inr`` and ``usd_per_credit``."""
        return list(self.raw.get("packs") or [])

    @property
    def trial_credits(self) -> Optional[int]:
        """Trial credits a new account gets once (None when the server grants none). They pay for every step."""
        return self.raw.get("trial_credits")

    @property
    def pricing_url(self) -> str:
        return self.raw.get("pricing_url") or ""

    def _repr_fields(self):
        return {"steps": {name: step.get("credits") for name, step in self.steps.items()}, "trial_credits": self.trial_credits}


class ServiceStatus(Model):
    @property
    def status(self) -> str:
        """operational, degraded, partial_outage, major_outage or maintenance."""
        return self.raw.get("status") or ""

    @property
    def operational(self) -> bool:
        return self.status == "operational"

    @property
    def notices(self) -> List[dict]:
        return list(self.raw.get("notices") or [])

    @property
    def api_version(self) -> Optional[str]:
        return (self.raw.get("api") or {}).get("version")

    def _repr_fields(self):
        return {"status": self.status, "api_version": self.api_version}


@dataclass(frozen=True)
class CallEvent:
    """What one client call did, passed to the ``on_call`` hook after the call ends.

    ``requests`` counts the HTTP requests the call made (resends and polls included).
    ``raised`` is the code of the error the call raised, if it raised. ``status``, ``credits``,
    ``step``, ``error_code`` and ``next_action`` describe the fetch result, for calls that have one.
    """

    op: str
    ok: bool
    elapsed: float
    requests: int
    resends: int = 0
    polls: int = 0
    http_status: Optional[int] = None
    raised: Optional[str] = None
    fetch_id: Optional[str] = None
    batch_id: Optional[str] = None
    url: Optional[str] = None
    idempotency_key: Optional[str] = None
    status: Optional[str] = None
    page_status: Optional[str] = None
    credits: int = 0
    step: Optional[str] = None
    error_code: Optional[str] = None
    next_action: Optional[str] = None
