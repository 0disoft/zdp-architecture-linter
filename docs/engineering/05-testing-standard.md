# Testing Standard

Status: Active

## Test ownership

Tests prove linter behavior, not the whole ZDP platform. A test should identify the policy source, fixture shape, expected rule ID, and expected pass/fail boundary.

## Required coverage by change type

- New rule: at least one fail case and one pass or exception case.
- Rule severity change: test proving the old boundary no longer applies or the stronger boundary now applies.
- CLI parser change: success, invalid argument, and JSON mode coverage.
- JSON output change: parseable structure and redaction coverage.
- Generated output/freshness change: check mode coverage and stale output failure.
- Source loader change: malformed source, missing source, and valid source coverage.

## Fixture families

- `fixtures/pass/**`: compact architecture policy pass cases.
- `fixtures/fail/**`: compact architecture policy fail cases with expected diagnostics.
- `fixtures/service-schema/pass/**`: full service schema pass cases.
- `fixtures/service-schema/fail/**`: full service schema fail cases.
- `fixtures/repository-service/{pass,fail}/**`: repository root service semantic reference cases.

Do not use one fixture family to prove another family의 contract.

## Validation selection

Use `VALIDATION.md` for mustflow intent mapping. Focused rule tests are acceptable when the changed rule is isolated. Cross-cutting loader, diagnostic, source proof, graph, normalize, diff, or CLI changes require full test.

## 정적 분석 입력 경계

`source-analysis.ts`는 oxc AST와 이진 탐색용 개행 인덱스를 제공한다. `structured-document.ts`는 YAML/JSON의 CST 토큰·노드 위치를 보존하고, 오류 envelope·i18n·타임스탬프 검사가 같은 문서를 재사용한다. 캐시는 `ValidationContext`의 파일 인덱스와 수명이 같으며 실행 사이에는 공유하지 않는다.

오류 envelope·i18n은 주석이나 문자열 속 가짜 필드를 구조로 해석하지 않는다. i18n의 `message_key`는 같은 객체에 속한 UI 문구에만 적용한다. JSX 접근성은 요소·속성·부모 관계로 검사한다. 파싱이 실패한 입력은 정규식 검사로 되돌리지 않고 진단한다. Source proof는 파싱 실패 시 증거를 인정하지 않는다.

Markdown의 서술형 계약과 Svelte/Astro/HTML 마크업은 기존 어댑터를 사용한다. CSS·SQL·Rust와 다른 검증기의 서술형 패턴은 이 AST 전환 범위에 포함하지 않는다.

## Anti-patterns

- Snapshotting a broad JSON blob when a stable field assertion would prove the behavior.
- Removing failing expectation without explaining the source policy change.
- Adding fixture data that looks like a real secret, token, provider payload, or customer record.
- Treating `generated/` as source truth.
