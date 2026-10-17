# Selective Validation

Status: Active

`validate`는 기본적으로 모든 규칙을 실행한다. 로컬 개발과 좁은 CI 검증에서는 registry selector로 실행 범위를 줄일 수 있다.

## Options

| Option | Meaning |
| --- | --- |
| `--rule <id>` | registry rule ID 또는 출력된 `ZDP-*` 진단 코드를 선택한다. 반복하거나 쉼표로 여러 ID를 전달할 수 있다. |
| `--group <group>` | 같은 group의 모든 rule을 선택한다. 반복하거나 쉼표로 여러 group을 전달할 수 있다. |
| `--severity <error\|warning>` | 해당 severity만 출력한다. 단일 severity로 등록된 rule은 실행 전에도 제외한다. |

`--rule`과 `--group`은 합집합이다. selector가 없으면 `global`·`structure` 스코프는 전체 registry를 실행하고, `repository` 스코프는 사전 검사와 저장소 입력을 사용하는 규칙만 실행한다. 명시한 rule·group은 해당 스코프의 기본 선택을 대체한다. severity만 지정하면 기본 선택을 유지한다. 알 수 없는 rule, group, severity는 검증을 시작하지 않고 CLI usage failure로 종료한다.

진단 코드가 여러 검증기에서 나오면 연결된 검증기를 모두 선택한다. 예를 들어 `ZDP-REF-001`은 중앙 서비스 참조와 선택 저장소의 참조 검사를 함께 실행한다. 선택 단위는 검증기이므로 같은 검증기의 다른 진단도 출력할 수 있다.

이벤트 버전 호환성·상태 전이·운영 정책 버전 후퇴처럼 revision 비교에서만 발생하는 코드는 `comparisonDiagnosticCodes`로 관련 규칙에 연결한다. 해당 코드로 `validate --rule`을 실행하면 현재 입력의 관련 정적 규칙을 선택한다. 이전 revision과의 비교는 `diff --base ...`에서 수행한다.

```txt
zdp-arch validate --architecture ../../docs/zdp-architecture --rule catalog.repositories
zdp-arch validate --architecture ../../docs/zdp-architecture --group service --severity error --json
zdp-arch validate --architecture ../../docs/zdp-architecture --repository . --rule repository.baseline
zdp-arch validate --architecture ../../docs/zdp-architecture --group repository,cross-cutting --severity warning
```

## Registry contract

`src/rule-registry.ts`의 각 entry는 아래 메타데이터를 가진다.

| Field | Contract |
| --- | --- |
| `id` | CLI와 코드가 공유하는 안정적인 선택 ID다. |
| `diagnosticCodes` | 해당 검증기가 출력하는 진단 코드 목록이다. 코드에서 검증기로 가는 역방향 인덱스도 이 선언으로 만든다. |
| `comparisonDiagnosticCodes` | 관련 정책의 revision 비교에서만 나오는 진단 코드다. |
| `group` | `schema`, `catalog`, `service`, `fixture`, `repository`, `cross-cutting` 중 하나다. |
| `defaultSeverity` | `error`, `warning`, `mixed` 중 하나다. 실제 diagnostic severity를 대체하지 않는다. |
| `sourceProof` | 규칙 의미를 뒷받침하는 architecture 문서, schema, catalog, rule, fixture, live contract 경로다. |
| `appliesTo` | 검사가 읽거나 판정하는 주요 파일 표면이다. |
| `inputs` | `architecture`, `repository-root`, `repository-contract` 중 필요한 입력이다. |

registry ID는 diagnostic `ruleId`와 별개다. 하나의 registry rule은 같은 정책 경계에서 나오는 여러 diagnostic ID를 실행할 수 있다. diagnostic ID의 호환성 계약은 `output-and-exit-codes.md`를 따른다.

`explain`의 각 진단은 `validationRules`에 연결된 규칙 메타데이터를 담고, text 출력은 selector와 정책 원천을 표시한다. SARIF의 `tool.driver.rules[].properties.validationRuleIds`와 `sourceProofs`도 같은 인덱스를 사용한다. revision 비교 전용 코드는 SARIF에 `comparisonOnly: true`와 비교 명령 안내를 추가한다. 기존 `ZDP-*` 출력 ID와 fingerprint 계산은 유지한다.

## Fail-closed boundary

`catalog.schema-preflight`는 `alwaysRun`이다. 선택 실행에서도 catalog와 rule YAML의 schema preflight를 건너뛰지 않는다. 잘못된 architecture 입력 위에서 일부 validator만 성공한 것처럼 보이게 만들지 않기 위해서다.

`--severity`는 preflight error를 숨기지 않는다. preflight가 통과한 뒤에만 선택된 validator 결과에 severity 필터를 적용한다.

## Repository input avoidance

선택된 rule metadata에 `repository-contract` 입력이 없으면 live `service.yaml`을 읽지 않는다. 예를 들어 `repository.baseline`은 repository root의 기본 파일만 검사하므로 malformed 또는 아직 작성되지 않은 `service.yaml`과 독립적으로 실행할 수 있다.

selector 없는 `global`·`structure` 검증은 전체 repository contract와 모든 규칙을 검사한다. `repository` 스코프도 선택 저장소의 계약을 읽지만, 전역 카탈로그·서비스 규칙과 아키텍처 fixture 검증은 생략한다.
