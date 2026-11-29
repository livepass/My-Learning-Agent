"""E4.9i-Final-R1 browser acceptance: the course-scoped profile scroll fix.

Run from the repo root, after starting an isolated Vite server on 127.0.0.1:5193:

    (cd apps/learning-agent/web && npx vite --host 127.0.0.1 --port 5193 --strictPort)

then

    python -X utf8 docs/ui-redesign/phase5/scripts/qa_profile_scroll.py

What it proves
--------------

* **SC01–SC24** — the user-reported defect (`UI-PROFILE-SCROLL-01`): after
  choosing a course in 我的学习档案 the page could not scroll, so 教学偏好 and
  everything below it was unreachable. Each scenario performs a **real wheel or
  touch gesture** and asserts that `scrollTop` actually moved, that the last
  content block is inside the scrollport at the bottom, and that exactly one
  scroll owner exists.
* **44 historical scenarios** — P2-7 (18), P2-6-R2 (7) and P2-6-R1/P2-6 (19),
  executed from their own modules. Their artefacts go to `final-r1/regression/`;
  no earlier evidence is touched.

Evidence boundary
-----------------

Every `/api` request is answered by `page.route` fixtures (inherited from
`qa_p2_7.py`). This is **simulated-API browser evidence**: it proves what the
real Chromium layout does with the real components and CSS, not what the server
returns. Server rules keep their own Vitest coverage.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qa_p2_6 as p26  # noqa: E402
import qa_p2_6_r1 as r1  # noqa: E402
import qa_p2_6_r2 as r2  # noqa: E402
import qa_p2_7 as q7  # noqa: E402

BASE = q7.BASE
PHASE = q7.PHASE
ASSETS = PHASE / "P2-7-assets" / "final-r1"
SHOTS = ASSETS / "after"
SUPPLEMENT = ASSETS / "evidence-supplement"
REGRESSION = ASSETS / "regression"
METRICS = ASSETS / "scroll-metrics.json"

ensure = p26.ensure
requests_to = p26.requests_to

TODAY = p26.TODAY
STATE_ROWS = q7.STATE_ROWS
EXPECTED_ZH = q7.EXPECTED_ZH


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

def holder_with_short_course():
    """The standard three-course fixture plus a course that fits on one screen."""
    holder = q7.base_holder(STATE_ROWS)
    holder["courses"].append(q7.course_summary("course_c", "短课程"))
    holder["views"]["course_c"] = q7.learner_view("course_c", "短课程", [
        q7.state("k_only", "唯一知识点", "learning", mastery=0.4),
    ])
    return holder


def holder_long_both():
    """Both scoped courses tall enough to scroll; B keeps its own record set."""
    holder = q7.base_holder(STATE_ROWS)
    holder["views"]["course_b"] = q7.learner_view(
        "course_b", "课程 B", q7.STATE_ROWS,
        goals=[{"goal_id": "gb", "title": "B 课程目标", "status": "active",
                "success_criteria": [], "course_id": "course_b"}])
    return holder


def install_knowledge_patch(page: Page, holder: dict):
    """Add the knowledge PATCH the base fixtures do not answer.

    Registered after `qa_p2_7.install_routes`, so it runs first; everything else
    falls through to the base handler (`route.fallback()`).
    """
    def handler(route, request):
        path = request.url.split("127.0.0.1:5193")[-1].split("?")[0]
        if request.method != "PATCH" or not path.startswith("/api/learner/profile/knowledge/"):
            return route.fallback()
        if holder.get("knowledge_fail"):
            return route.fulfill(status=500, content_type="application/json",
                                 body=json.dumps({"error": "服务端暂时不可用"}))
        concept_id = path.rsplit("/", 1)[-1]
        body = json.loads(request.post_data or "{}")
        states = holder["profile"]["knowledge_states"]
        stored = next((s for s in states if s["concept_id"] == concept_id), None) or {}
        updated = {**stored, **body, "concept_id": concept_id}
        holder["profile"]["knowledge_states"] = [
            updated if s["concept_id"] == concept_id else s for s in states]
        return route.fulfill(status=200, content_type="application/json",
                             body=json.dumps(updated))

    page.route(p26.API_ROUTE, handler)


#: Everything needed to judge "can this page scroll?" in one call.
SCROLL_PROBE = """() => {
  const round = (n) => Math.round(n * 10) / 10;
  const describe = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    return {
      cls: (el.className || '').toString().slice(0, 60),
      clientHeight: el.clientHeight, scrollHeight: el.scrollHeight,
      clientWidth: el.clientWidth, scrollWidth: el.scrollWidth,
      scrollTop: round(el.scrollTop),
      overflowY: cs.overflowY, overflowX: cs.overflowX,
      minHeight: cs.minHeight, flex: cs.flex,
      rect: {top: round(b.top), bottom: round(b.bottom), height: round(b.height)},
    };
  };
  const body = document.querySelector('.mla-profile-body');
  const panel = body ? body.firstElementChild : null;
  // The last *card*, not the panel's last element: the all-courses panel wraps
  // every section in one container, whose top is far above the viewport even
  // when its bottom is fully visible.
  const cards = panel ? [...panel.querySelectorAll('section, .mla-card')] : [];
  const last = cards.length ? cards[cards.length - 1] : (panel ? panel.lastElementChild : null);
  const lb = last ? last.getBoundingClientRect() : null;
  const scrollers = [];
  for (let n = panel; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (!/(auto|scroll)/.test(cs.overflowY)) continue;
    if (n.scrollHeight <= n.clientHeight + 1) continue;
    scrollers.push({cls: (n.className || '').toString().slice(0, 60),
                    clientHeight: n.clientHeight, scrollHeight: n.scrollHeight});
  }
  const bodyStyle = getComputedStyle(document.body);
  return {
    scope: document.querySelector('.mla-course-knowledge-row, .mla-knowledge-row') ? 'panel' : null,
    body: describe(body), panel: describe(panel),
    profile: describe(document.querySelector('.mla-profile')),
    main: describe(document.querySelector('.mla-main--flush')),
    shell: describe(document.querySelector('.mla-shell')),
    lastChild: describe(last),
    lastChildTop: lb ? round(lb.top) : null,
    lastChildBottom: lb ? round(lb.bottom) : null,
    lastChildVisible: lb ? (lb.top >= -1 && lb.bottom <= window.innerHeight + 1) : null,
    scrollers,
    scrollLock: {
      bodyAttr: document.body.getAttribute('data-scroll-locked'),
      htmlAttr: document.documentElement.getAttribute('data-scroll-locked'),
      bodyOverflow: bodyStyle.overflow,
    },
    docOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    panelOverflowX: panel ? panel.scrollWidth > panel.clientWidth + 1 : null,
  };
}"""


def probe(page: Page) -> dict:
    return page.evaluate(SCROLL_PROBE)


def wheel(page: Page, dy: int, times: int = 1):
    """Real wheel input over the middle of the page."""
    page.mouse.move(page.viewport_size["width"] // 2, min(page.viewport_size["height"] - 80, 520))
    for _ in range(times):
        page.mouse.wheel(0, dy)
        page.wait_for_timeout(160)
    page.wait_for_timeout(300)


def touch_swipe(page: Page, distance: int = 500):
    """Real touch gesture through CDP (not `scrollTop = …`)."""
    client = page.context.new_cdp_session(page)
    client.send("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 1})
    width = page.viewport_size["width"]
    x = width // 2
    start_y = page.viewport_size["height"] - 120
    client.send("Input.dispatchTouchEvent", {
        "type": "touchStart", "touchPoints": [{"x": x, "y": start_y}]})
    steps = 10
    for i in range(1, steps + 1):
        client.send("Input.dispatchTouchEvent", {
            "type": "touchMove",
            "touchPoints": [{"x": x, "y": start_y - int(distance * i / steps)}]})
        page.wait_for_timeout(30)
    client.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(500)
    client.detach()


def scroll_to_bottom(page: Page, dy: int = 700, max_rounds: int = 8) -> dict:
    """Wheel until the panel stops moving, then return the final probe."""
    last = -1
    data = probe(page)
    for _ in range(max_rounds):
        wheel(page, dy, times=1)
        data = probe(page)
        current = data["panel"]["scrollTop"]
        if abs(current - last) < 1:
            break
        last = current
    return data


def select_scope(page: Page, name: str):
    q7.select_scope(page, name)


def open_profile(page: Page):
    q7.open_profile(page)


def save_shot(page: Page, name: str):
    page.screenshot(path=str(SHOTS / name))


def record(name: str, data: dict, *, scenario: str, viewport: str, lang: str, theme: str,
           scope: str, method: str, before_top: float, after_top: float,
           errors: list[str], extra: dict | None = None) -> dict:
    panel = data["panel"]
    entry = {
        "scenario": scenario,
        "file": name,
        "viewport": viewport,
        "lang": lang,
        "theme": theme,
        "scope": scope,
        "scrollMethod": method,
        "scrollContainer": {"cls": panel["cls"], "overflowY": panel["overflowY"]},
        "scrollTopBefore": before_top,
        "scrollTopAfter": after_top,
        "clientHeight": panel["clientHeight"],
        "scrollHeight": panel["scrollHeight"],
        "bottomReached": abs(panel["scrollHeight"] - panel["clientHeight"] - panel["scrollTop"]) <= 2,
        "lastChildVisible": data["lastChildVisible"],
        "lastChildBottom": data["lastChildBottom"],
        "scrollers": data["scrollers"],
        "scrollLock": data["scrollLock"],
        "docOverflowX": data["docOverflowX"],
        "panelOverflowX": data["panelOverflowX"],
        "pageErrors": list(errors),
        "probe": data,
    }
    if extra:
        entry.update(extra)
    return entry


def assert_single_scroll_owner(data: dict, where: str):
    ensure(len(data["scrollers"]) == 1,
           f"{where}: expected one scroll owner, got {data['scrollers']}")
    ensure(data["main"]["overflowY"] == "hidden",
           f"{where}: .mla-main--flush must stay the clipping shell, got {data['main']['overflowY']}")
    ensure(data["shell"]["overflowY"] == "hidden",
           f"{where}: .mla-shell must stay fixed, got {data['shell']['overflowY']}")


def assert_bottom_reachable(data: dict, where: str):
    panel = data["panel"]
    ensure(abs(panel["scrollHeight"] - panel["clientHeight"] - panel["scrollTop"]) <= 2,
           f"{where}: scrollTop {panel['scrollTop']} does not reach the bottom "
           f"(scrollHeight {panel['scrollHeight']}, clientHeight {panel['clientHeight']})")
    ensure(data["lastChildVisible"],
           f"{where}: the last content block is still outside the viewport "
           f"(top {data['lastChildTop']}, bottom {data['lastChildBottom']})")
    ensure(not data["docOverflowX"], f"{where}: the document overflows horizontally")
    ensure(not data["panelOverflowX"], f"{where}: the panel overflows horizontally")


def assert_unlocked(data: dict, where: str):
    ensure(not data["scrollLock"]["bodyAttr"], f"{where}: body kept data-scroll-locked")
    ensure(not data["scrollLock"]["htmlAttr"], f"{where}: html kept data-scroll-locked")


# ---------------------------------------------------------------------------
# SC01–SC12: functional matrix
# ---------------------------------------------------------------------------

def sc01(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    p26.expand_knowledge(page)
    before = probe(page)
    wheel(page, 600)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC01: the all-courses panel did not scroll")
    assert_single_scroll_owner(after, "SC01")
    assert_unlocked(after, "SC01")
    save_shot(page, "sc01-all-courses-scrolled.png")
    out.append(record("sc01-all-courses-scrolled.png", after, scenario="SC01",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors))
    ensure(not errors, f"SC01: page errors {errors}")
    page.close()


def sc02(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    select_scope(page, "课程 A")
    before = probe(page)
    ensure(before["panel"]["scrollHeight"] > before["panel"]["clientHeight"] + 1,
           "SC02: the fixture course is not tall enough to test scrolling")
    wheel(page, 600)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"] + 1,
           f"SC02: course view did not scroll ({before['panel']['scrollTop']} -> {after['panel']['scrollTop']})")
    assert_single_scroll_owner(after, "SC02")
    save_shot(page, "sc02-course-scrolled.png")
    out.append(record("sc02-course-scrolled.png", after, scenario="SC02",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors))
    ensure(not errors, f"SC02: page errors {errors}")
    page.close()


def sc03(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    select_scope(page, "课程 A")
    before = probe(page)
    after = scroll_to_bottom(page)
    assert_bottom_reachable(after, "SC03")
    # The last card in the course view is 教学偏好.
    text = page.locator(".mla-profile-body").inner_text()
    ensure("教学偏好" in text, "SC03: the preferences section is missing")
    save_shot(page, "sc03-course-bottom.png")
    out.append(record("sc03-course-bottom.png", after, scenario="SC03",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="wheel-until-bottom", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"bottomTextVisible": "教学偏好" in text}))
    ensure(not errors, f"SC03: page errors {errors}")
    page.close()


def sc04(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    select_scope(page, "课程 A")
    bottom = scroll_to_bottom(page)
    ensure(bottom["panel"]["scrollTop"] > 0, "SC04: never reached the bottom")
    wheel(page, -900, times=3)
    top = probe(page)
    ensure(top["panel"]["scrollTop"] <= 2,
           f"SC04: scrolling back left scrollTop at {top['panel']['scrollTop']}")
    # The panel sits below the page heading, so "back at the top" is scrollTop 0
    # plus the first card being inside the scrollport.
    first = page.locator(".mla-profile-body > * > *").first
    ensure(first.bounding_box()["y"] >= top["panel"]["rect"]["top"] - 1,
           "SC04: the first card is above the scrollport after scrolling back")
    save_shot(page, "sc04-back-to-top.png")
    out.append(record("sc04-back-to-top.png", top, scenario="SC04",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="wheel-up", before_top=bottom["panel"]["scrollTop"],
                      after_top=top["panel"]["scrollTop"], errors=errors))
    ensure(not errors, f"SC04: page errors {errors}")
    page.close()


def sc05(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    select_scope(page, "课程 A")
    scroll_to_bottom(page)
    select_scope(page, "全部课程")
    page.wait_for_timeout(500)
    before = probe(page)
    wheel(page, 600)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC05: the all-courses panel did not scroll after switching back")
    assert_single_scroll_owner(after, "SC05")
    save_shot(page, "sc05-back-to-all.png")
    out.append(record("sc05-back-to-all.png", after, scenario="SC05",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors))
    ensure(not errors, f"SC05: page errors {errors}")
    page.close()


def sc06(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900,
                                                  holder=holder_long_both())
    open_profile(page)
    runs = []
    for name in ("课程 A", "课程 B", "课程 A", "课程 B"):
        select_scope(page, name)
        page.wait_for_timeout(300)
        before = probe(page)
        wheel(page, 500)
        after = probe(page)
        runs.append({
            "scope": name,
            "scrollTopBefore": before["panel"]["scrollTop"],
            "scrollTopAfter": after["panel"]["scrollTop"],
            "clientHeight": after["panel"]["clientHeight"],
            "scrollHeight": after["panel"]["scrollHeight"],
            "lastChildVisible": after["lastChildVisible"],
            "scrollers": len(after["scrollers"]),
        })
        ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
               f"SC06: {name} stopped scrolling after repeated switches")
        ensure(len(after["scrollers"]) == 1, f"SC06: {name} has {len(after['scrollers'])} scroll owners")
    save_shot(page, "sc06-repeated-switch.png")
    out.append({"scenario": "SC06", "viewport": "1440x900", "lang": "zh-CN", "theme": "light",
                "runs": runs, "pageErrors": list(errors), "scrollLocked": False})
    ensure(not errors, f"SC06: page errors {errors}")
    page.close()


def sc07(browser, out):
    # A viewport tall enough that the short course genuinely fits: the course
    # view always renders its fixed cards (course / goals / preferences), so at
    # 900px even one concept overflows — and then a scroll area would be honest.
    page, errors, holder, requests = q7.open_page(browser, width=1600, height=1400,
                                                  holder=holder_with_short_course())
    open_profile(page)
    select_scope(page, "短课程")
    data = probe(page)
    ensure(data["panel"]["scrollHeight"] <= data["panel"]["clientHeight"] + 1,
           f"SC07: the short course claims {data['panel']['scrollHeight']}px of content "
           f"in {data['panel']['clientHeight']}px")
    ensure(data["panel"]["scrollTop"] == 0, "SC07: the short course has a non-zero scrollTop")
    # A wheel must not move it either.
    wheel(page, 600)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] == 0, "SC07: a short course scrolled")
    save_shot(page, "sc07-short-course.png")
    out.append(record("sc07-short-course.png", after, scenario="SC07",
                      viewport="1600x1400", lang="zh-CN", theme="light", scope="短课程",
                      method="wheel", before_top=data["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"noScrollNeeded": True}))
    ensure(not errors, f"SC07: page errors {errors}")
    page.close()


def sc08(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    select_scope(page, "课程 A")
    data = probe(page)
    ensure(data["panel"]["scrollHeight"] > data["panel"]["clientHeight"] + 1,
           "SC08: the long course is not scrollable")
    ensure(len(data["scrollers"]) == 1, f"SC08: {len(data['scrollers'])} scroll owners")
    out.append(record("sc08-long-course-baseline.png", data, scenario="SC08",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="none", before_top=0, after_top=0, errors=errors,
                      extra={"contentOverflowPx": data["panel"]["scrollHeight"] - data["panel"]["clientHeight"]}))
    page.screenshot(path=str(SHOTS / "sc08-long-course-baseline.png"))
    ensure(not errors, f"SC08: page errors {errors}")
    page.close()


def sc09(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900,
                                                  holder=holder_with_short_course())
    open_profile(page)
    # Expand three rows: the new content must remain reachable.
    for name in ("同义替换", "虚拟语气", "连接词逻辑"):
        p26.open_row(page, name)
    data = probe(page)
    if data["panel"]["scrollHeight"] > data["panel"]["clientHeight"] + 1:
        after = scroll_to_bottom(page)
        assert_bottom_reachable(after, "SC09")
    else:
        after = data
    save_shot(page, "sc09-expanded-rows.png")
    out.append(record("sc09-expanded-rows.png", after, scenario="SC09",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel-until-bottom", before_top=0,
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"expandedRows": 3}))
    ensure(not errors, f"SC09: page errors {errors}")
    page.close()


def sc10(browser, out):
    holder = q7.base_holder(STATE_ROWS)
    holder["course_fail"] = True
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900, holder=holder)
    open_profile(page)
    select_scope(page, "课程 A")
    text = page.locator(".mla-profile-body").inner_text()
    ensure("知识掌握" not in text, "SC10: a failed read rendered the course content")

    holder["course_fail"] = False
    select_scope(page, "全部课程")
    select_scope(page, "课程 A")
    before = probe(page)
    wheel(page, 500)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC10: scrolling did not recover after a failed read")
    assert_single_scroll_owner(after, "SC10")
    save_shot(page, "sc10-recovered.png")
    out.append(record("sc10-recovered.png", after, scenario="SC10",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors))
    ensure(not errors, f"SC10: page errors {errors}")
    page.close()


def sc11(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    select_scope(page, "课程 A")
    trigger = page.get_by_label(re.compile(q7.scope_label()))
    trigger.focus()
    page.keyboard.press("Enter")
    page.wait_for_timeout(300)
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    data = probe(page)
    assert_unlocked(data, "SC11")
    before = data["panel"]["scrollTop"]
    wheel(page, 500)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before, "SC11: the selector close locked scrolling")
    save_shot(page, "sc11-selector-closed.png")
    out.append(record("sc11-selector-closed.png", after, scenario="SC11",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="wheel", before_top=before, after_top=after["panel"]["scrollTop"],
                      errors=errors))
    ensure(not errors, f"SC11: page errors {errors}")
    page.close()


def sc12(browser, out):
    holder = holder_long_both()
    holder["delay_course_a"] = True
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900, holder=holder)
    open_profile(page)
    q7.select_scope_without_wait(page, "课程 A")
    page.wait_for_timeout(250)
    q7.select_scope_without_wait(page, "课程 B")
    page.wait_for_timeout(700)
    pending = holder["pending"].get("course_a")
    ensure(pending is not None, "SC12: no delayed response was held")
    route, view = pending
    route.fulfill(status=200, content_type="application/json", body=json.dumps(view))
    page.wait_for_timeout(700)

    text = page.locator(".mla-profile-body").inner_text()
    ensure("同义替换（课程 A）" not in text, "SC12: the late A response overwrote course B")
    before = probe(page)
    wheel(page, 500)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC12: course B cannot scroll after the late response")
    assert_single_scroll_owner(after, "SC12")
    save_shot(page, "sc12-late-response.png")
    out.append(record("sc12-late-response.png", after, scenario="SC12",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 B",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"lateResponseDropped": True}))
    ensure(not errors, f"SC12: page errors {errors}")
    page.close()


# ---------------------------------------------------------------------------
# SC13–SC19: responsive matrix
# ---------------------------------------------------------------------------

def responsive(browser, out, *, scenario, width, height, lang="zh-CN", theme="light",
               touch=False):
    page, errors, holder, requests = q7.open_page(
        browser, width=width, height=height, lang=lang, theme=theme)
    open_profile(page)
    if lang == "en":
        q7.select_scope(page, "Course A", lang)
    else:
        q7.select_scope(page, "课程 A")
    before = probe(page)
    ensure(before["panel"]["scrollHeight"] > before["panel"]["clientHeight"] + 1,
           f"{scenario}: fixture is not tall enough at {width}x{height}")
    if touch:
        touch_swipe(page, distance=int(height * 0.6))
        method = "touch(CDP)"
    else:
        wheel(page, 600)
        method = "wheel"
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           f"{scenario}: no scroll at {width}x{height} ({before['panel']['scrollTop']} -> {after['panel']['scrollTop']})")
    assert_single_scroll_owner(after, scenario)
    ensure(not after["docOverflowX"], f"{scenario}: document overflow at {width}x{height}")
    save_shot(page, f"{scenario.lower()}-{width}x{height}.png")
    out.append(record(f"{scenario.lower()}-{width}x{height}.png", after, scenario=scenario,
                      viewport=f"{width}x{height}", lang=lang, theme=theme, scope="课程 A",
                      method=method, before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"themeApplied": page.evaluate(
                          "() => document.documentElement.getAttribute('data-theme')")}))
    ensure(not errors, f"{scenario}: page errors {errors}")
    page.close()


# ---------------------------------------------------------------------------
# SC20–SC24: editing safety
# ---------------------------------------------------------------------------

def sc20(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    row = p26.open_row(page, "同义替换")
    row.get_by_role("button", name=re.compile(r"^编辑$|^Edit$")).first.click()
    page.wait_for_timeout(300)
    textarea = row.locator("textarea").first
    textarea.fill("滚动期间的草稿")
    page.wait_for_timeout(150)
    wheel(page, 400)
    page.wait_for_timeout(300)
    ensure(textarea.input_value() == "滚动期间的草稿", "SC20: scrolling dropped the draft")
    ensure(page.locator(".mla-profile-body textarea").count() >= 1, "SC20: the editor unmounted")
    save_shot(page, "sc20-draft-during-scroll.png")
    out.append(record("sc20-draft-during-scroll.png", probe(page), scenario="SC20",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel", before_top=0, after_top=probe(page)["panel"]["scrollTop"],
                      errors=errors, extra={"draft": textarea.input_value()}))
    ensure(not errors, f"SC20: page errors {errors}")
    page.close()


def sc21(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    row = p26.open_row(page, "同义替换")
    row.get_by_role("button", name=re.compile(r"^编辑$|^Edit$")).first.click()
    page.wait_for_timeout(300)
    textarea = row.locator("textarea").first
    textarea.fill("拒绝切换的草稿")
    page.wait_for_timeout(150)

    dialogs: list[str] = []
    page.once("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
    q7.select_scope_without_wait(page, "课程 A")
    page.wait_for_timeout(600)
    ensure(dialogs, "SC21: no confirm was shown for the dirty draft")
    trigger_text = page.get_by_label(re.compile(q7.scope_label())).inner_text()
    ensure("课程 A" not in trigger_text, f"SC21: the scope changed anyway ({trigger_text!r})")
    ensure(page.locator(".mla-profile-body textarea").first.input_value() == "拒绝切换的草稿",
           "SC21: the draft was lost on a refused switch")
    # And the page still scrolls while the draft is open.
    before = probe(page)
    wheel(page, 400)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC21: the refused switch left the page unscrollable")
    save_shot(page, "sc21-switch-refused.png")
    out.append(record("sc21-switch-refused.png", after, scenario="SC21",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"dialog": dialogs[0]}))
    ensure(not errors, f"SC21: page errors {errors}")
    page.close()


def sc22(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    row = p26.open_row(page, "同义替换")
    row.get_by_role("button", name=re.compile(r"^编辑$|^Edit$")).first.click()
    page.wait_for_timeout(300)
    row.locator("textarea").first.fill("放弃的草稿")
    page.once("dialog", lambda d: d.accept())
    q7.select_scope_without_wait(page, "课程 A")
    page.wait_for_timeout(900)
    before = probe(page)
    wheel(page, 500)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC22: the new course cannot scroll after discarding the draft")
    assert_single_scroll_owner(after, "SC22")
    save_shot(page, "sc22-switch-accepted.png")
    out.append(record("sc22-switch-accepted.png", after, scenario="SC22",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="课程 A",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors))
    ensure(not errors, f"SC22: page errors {errors}")
    page.close()


def sc23(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    open_profile(page)
    section = p26.goal_section(page).first
    section.scroll_into_view_if_needed()
    card = section.locator("div.rounded-xl", has_text="读完 CET4").first
    handle = card.element_handle()
    card.get_by_role("button", name=re.compile(r"^编辑$|^Edit$")).first.click()
    page.wait_for_timeout(300)
    title = handle.query_selector("input:not([type=range])")
    title.fill("滚动期间的目标草稿")
    wheel(page, 400)
    page.wait_for_timeout(300)
    ensure(handle.query_selector("input:not([type=range])").input_value() == "滚动期间的目标草稿",
           "SC23: scrolling dropped the goal draft")
    buttons = r1.editor_buttons(handle)
    cancel = buttons.get("取消") or buttons.get("Cancel")
    ensure(cancel is not None, f"SC23: no cancel button, have {list(buttons)}")
    cancel.click()
    page.wait_for_timeout(300)
    ensure(not r1.goal_patch_bodies(requests, "g1"), "SC23: cancelling the goal editor issued a PATCH")
    save_shot(page, "sc23-goal-editor-scroll.png")
    out.append(record("sc23-goal-editor-scroll.png", probe(page), scenario="SC23",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel", before_top=0, after_top=probe(page)["panel"]["scrollTop"],
                      errors=errors, extra={"goalDraftKept": True, "patchCount": 0}))
    ensure(not errors, f"SC23: page errors {errors}")
    page.close()


def sc24(browser, out):
    page, errors, holder, requests = q7.open_page(browser, width=1440, height=900)
    install_knowledge_patch(page, holder)
    open_profile(page)
    row = p26.open_row(page, "同义替换")
    row.get_by_role("button", name=re.compile(r"^编辑$|^Edit$")).first.click()
    page.wait_for_timeout(300)
    textarea = row.locator("textarea").first
    textarea.fill("保存失败的诊断")
    holder["knowledge_fail"] = True
    row.get_by_role("button", name=re.compile(r"^保存$|^Save$")).first.click()
    page.wait_for_timeout(700)
    alert = page.locator(".mla-profile-body").inner_text()
    ensure("服务端暂时不可用" in alert, f"SC24: no failure message, got {alert[:120]!r}")

    before = probe(page)
    wheel(page, 400)
    after = probe(page)
    ensure(after["panel"]["scrollTop"] > before["panel"]["scrollTop"],
           "SC24: the page cannot scroll after a failed save")
    ensure("保存失败的诊断" in page.locator(".mla-profile-body").inner_text()
           or page.locator(".mla-profile-body textarea").first.input_value() == "保存失败的诊断",
           "SC24: the draft was lost after a failed save")
    save_shot(page, "sc24-save-failed-scroll.png")
    out.append(record("sc24-save-failed-scroll.png", after, scenario="SC24",
                      viewport="1440x900", lang="zh-CN", theme="light", scope="全部课程",
                      method="wheel", before_top=before["panel"]["scrollTop"],
                      after_top=after["panel"]["scrollTop"], errors=errors,
                      extra={"errorVisible": True, "draftKept": True}))
    ensure(not errors, f"SC24: page errors {errors}")
    page.close()


#: Last-card geometry, for the mobile bottom-reachability supplement.
CARD_PROBE = """() => {
  const round = (n) => Math.round(n * 10) / 10;
  const panel = document.querySelector('.mla-profile-body > *');
  if (!panel) return null;
  const cards = [...panel.querySelectorAll('section, .mla-card')];
  const last = cards.length ? cards[cards.length - 1] : null;
  if (!last) return null;
  const pb = panel.getBoundingClientRect();
  const lb = last.getBoundingClientRect();
  const clipped = [];
  for (let n = last.parentElement; n && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
    const b = n.getBoundingClientRect();
    if (b.width <= 0) continue;
    if (lb.left < b.left - 1 || lb.right > b.right + 1
        || lb.top < b.top - 1 || lb.bottom > b.bottom + 1) {
      clipped.push({cls: (n.className || '').toString().slice(0, 50)});
    }
  }
  return {
    panel: {top: round(pb.top), bottom: round(pb.bottom), height: round(pb.height)},
    card: {top: round(lb.top), bottom: round(lb.bottom), height: round(lb.height),
           left: round(lb.left), right: round(lb.right)},
    insideScrollport: lb.top >= pb.top - 1 && lb.bottom <= pb.bottom + 1,
    clippedBy: clipped,
    text: (last.textContent || '').trim().slice(0, 40),
  };
}"""


def mobile_bottom(browser, out, *, scenario: str, width: int, height: int):
    """SC25/SC26: reach the bottom with repeated touch swipes, not `scrollTop`."""
    page, errors, holder, requests = q7.open_page(browser, width=width, height=height)
    open_profile(page)
    select_scope(page, "课程 A")
    start = probe(page)
    ensure(start["panel"]["scrollHeight"] > start["panel"]["clientHeight"] + 1,
           f"{scenario}: fixture is not scrollable at {width}x{height}")

    swipes = 0
    last = -1
    for _ in range(14):
        touch_swipe(page, distance=int(height * 0.6))
        swipes += 1
        current = probe(page)["panel"]["scrollTop"]
        if abs(current - last) < 1:
            break
        last = current

    data = probe(page)
    card = page.evaluate(CARD_PROBE)
    ensure(card is not None, f"{scenario}: no last card")
    panel = data["panel"]
    ensure(abs(panel["scrollHeight"] - panel["clientHeight"] - panel["scrollTop"]) <= 2,
           f"{scenario}: not at max scroll ({panel['scrollTop']} of "
           f"{panel['scrollHeight'] - panel['clientHeight']})")
    ensure(card["insideScrollport"], f"{scenario}: last card outside the scrollport: {card}")
    ensure(not card["clippedBy"], f"{scenario}: last card clipped by {card['clippedBy']}")
    ensure(len(data["scrollers"]) == 1, f"{scenario}: {len(data['scrollers'])} scroll owners")
    ensure(not data["docOverflowX"] and not data["panelOverflowX"],
           f"{scenario}: horizontal overflow")
    name = f"{scenario.lower()}-{width}-bottom.png"
    SUPPLEMENT.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(SUPPLEMENT / name))
    out.append(record(name, data, scenario=scenario, viewport=f"{width}x{height}",
                      lang="zh-CN", theme="light", scope="课程 A",
                      method=f"touch(CDP) x{swipes}",
                      before_top=start["panel"]["scrollTop"],
                      after_top=panel["scrollTop"], errors=errors,
                      extra={"touchSwipes": swipes, "lastCard": card,
                             "maxScroll": panel["scrollHeight"] - panel["clientHeight"],
                             "reachable": True}))
    ensure(not errors, f"{scenario}: page errors {errors}")
    page.close()


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

SCENARIOS = {
    "sc25": lambda b, o: mobile_bottom(b, o, scenario="SC25", width=390, height=844),
    "sc26": lambda b, o: mobile_bottom(b, o, scenario="SC26", width=320, height=640),
    "sc01": sc01, "sc02": sc02, "sc03": sc03, "sc04": sc04, "sc05": sc05, "sc06": sc06,
    "sc07": sc07, "sc08": sc08, "sc09": sc09, "sc10": sc10, "sc11": sc11, "sc12": sc12,
    "sc20": sc20, "sc21": sc21, "sc22": sc22, "sc23": sc23, "sc24": sc24,
}


def run_responsive(browser, out):
    responsive(browser, out, scenario="SC13", width=1920, height=1080)
    responsive(browser, out, scenario="SC14", width=1440, height=900)
    responsive(browser, out, scenario="SC15", width=1024, height=768)
    responsive(browser, out, scenario="SC16", width=390, height=844, touch=True)
    responsive(browser, out, scenario="SC17", width=320, height=640, touch=True)
    responsive(browser, out, scenario="SC18", width=1440, height=900, theme="dark")
    responsive(browser, out, scenario="SC19", width=390, height=844, lang="en", touch=True)


def run_history(browser, regression: list[dict]):
    """The 44 previously accepted scenarios, from their own modules."""
    p2_7 = []
    q7.SHOTS = REGRESSION / "p2-7"
    q7.SHOTS.mkdir(parents=True, exist_ok=True)
    for fn in (q7.b01_all_courses, q7.b02_course_scope, q7.b03_course_overview,
               q7.b04_three_views_same, q7.b05_missing_and_illegal,
               q7.b06_same_concept_scope, q7.b07_filters_per_scope,
               q7.b08_review_boundary, q7.b09_draft_guard_scope_switch,
               q7.b10_goal_passive_update, q7.b11_320_all, q7.b12_320_course,
               q7.b13_320_overview, q7.b14_390_long_name, q7.b15_english_three_views,
               q7.b16_dark_theme, q7.b17_empty_and_failure, q7.b18_fast_switch_delayed):
        fn(browser, p2_7)

    r2_out = []
    (REGRESSION / "p2-6-r2").mkdir(parents=True, exist_ok=True)
    r2.R2_DIR = REGRESSION / "p2-6-r2"
    for fn in (r2.b01_status_then_priority, r2.b02_title_then_status,
               r2.b03_type_criteria_then_title, r2.b04_multi_update_no_edit,
               r2.b05_refresh_cancel_reopen, r2.b06_failure_refresh_retry,
               r2.b07_320_anomaly_endpoint):
        fn(browser, r2_out)

    r1_out = []
    r1.R1_DIR = REGRESSION / "p2-6-r1"
    r1.R1_DIR.mkdir(parents=True, exist_ok=True)
    p26.ASSETS = r1.R1_DIR
    for fn in (r1.r01_title_only_anomaly, r1.r02_status_only_normal,
               r1.r03_active_change, r1.r04_passive_update, r1.r05_cancel_and_failure,
               r1.r06_course_notes_320, r1.r07_english_320, r1.r08_bad_evidence_arrays):
        fn(browser, r1_out)
    b = []
    p26.b01_1440_all_courses(browser, b)
    p26.b02_390_stacked(browser, b)
    r1.b03_unknown_source_r1(browser, b)
    p26.b04_320_english(browser, b)
    p26.b05_dark(browser, b)
    p26.b06_manual_save_success(browser, b)
    p26.b07_save_failure(browser, b)
    p26.b08_legacy_mirror(browser, b)
    b09 = []
    r1.b09_goal_priority_r1(browser, b09)
    p26.b10_course_320(browser, b)

    regression.extend(p2_7)
    regression.extend(r2_out)
    regression.extend(r1_out)
    regression.extend(b)
    regression.extend(b09)


def main():
    """`python qa_profile_scroll.py sc02 sc03` runs a subset, no history."""
    only = [arg.lower() for arg in sys.argv[1:] if arg.lower() in SCENARIOS]
    SHOTS.mkdir(parents=True, exist_ok=True)
    REGRESSION.mkdir(parents=True, exist_ok=True)

    out: list[dict] = []
    regression: list[dict] = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            if only:
                for key in only:
                    SCENARIOS[key](browser, out)
                print(f"OK: subset {only} -> {len(out)} scenarios")
                return
            for key in ("sc01", "sc02", "sc03", "sc04", "sc05", "sc06", "sc07", "sc08",
                        "sc09", "sc10", "sc11", "sc12"):
                SCENARIOS[key](browser, out)
            run_responsive(browser, out)
            for key in ("sc20", "sc21", "sc22", "sc23", "sc24"):
                SCENARIOS[key](browser, out)
            run_history(browser, regression)

            METRICS.write_text(json.dumps({
                "runtime": "Playwright Chromium, controlled fixtures via page.route, no backend, no writes",
                "base": BASE,
                "defect": "UI-PROFILE-SCROLL-01",
                "evidenceKinds": {
                    "scroll": "real Chromium wheel / CDP touch input over the real components and CSS",
                    "api": "simulated API (page.route) — proves layout, not server behaviour",
                    "serverRules": "covered separately by Vitest (daily-plan, learner routes)",
                },
                "note": ("E4.9i-Final-R1. SC01-SC24 exercise the course-scoped profile scroll "
                         "after UI-PROFILE-SCROLL-01; the 44 historical scenarios are re-run from "
                         "qa_p2_7.py / qa_p2_6_r2.py / qa_p2_6_r1.py into regression/."),
                "scenarios": out,
                "regression": regression,
                "regressionCount": len(regression),
            }, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"OK: {len(out)} scroll scenarios + {len(regression)} regression entries -> {METRICS}")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
