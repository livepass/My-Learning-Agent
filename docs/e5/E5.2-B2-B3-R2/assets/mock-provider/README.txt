E5.2-B2-B3-R2 — local mock provider used by the integration tests

Implementation: scripts/b2b3/__tests__/mock-provider.ts
Transport: node:http, bound to 127.0.0.1 on an ephemeral port.
Endpoint: POST <url>/chat/completions, OpenAI-compatible request/response.

It records, per request:
  index            1-based order it arrived
  path             request path
  prompt_sha256    sha256 of the user prompt
  kind             plan | e1 | e0 | e2, from the production prompt markers
  at               timestamp

Failure injection (per test):
  failAt     set of ordinals answered with HTTP 500
  garbageAt  set of ordinals answered with a non-JSON body
  truncateAt set of ordinals answered with finish_reason "length"

Replies are derived from the prompt text (rubric criterion ids, student answer,
plan indicators), so the mock does not need to know which case it is serving.

Safety:
  - loopback only (127.0.0.1)
  - no real API key: the tests set B2B3_TEST_KEY to a dummy value
  - no external request is possible: base_url is the mock's own URL
  - the test authorization is separate from assets/authorization/execution-authorization.json
  - all run directories are under the OS temp dir
