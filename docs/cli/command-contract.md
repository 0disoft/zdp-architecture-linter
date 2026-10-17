# Command Contract

Status: Active

이 문서는 `zdp-arch` CLI의 명령 계약이다. 실제 parser와 구현은 `src/cli.ts`와 관련 report/validation module이 소유한다.

## Global contract

- `--architecture <path>`는 `zdp-architecture` 루트를 가리킨다.
- `--repository <path>` 또는 `--repo <repo>`는 검증 대상 저장소 루트 또는 task pack 대상 repo ID를 가리킨다.
- `--json`은 자동화가 읽을 수 있는 JSON을 stdout으로 출력한다.
- CLI는 provider API, GitHub mutation, deployment, secret rotation, database migration을 실행하지 않는다.
- 정책 판단은 `zdp-architecture` 원천 파일에서 오며, 이 저장소가 새 ZDP 정책을 임의로 만들지 않는다.

## Commands

| Command | Purpose | Writes | Primary modules |
| --- | --- | --- | --- |
| `validate` | architecture root와 선택 repository root의 계약을 검증한다. | 없음 | `src/validation.ts`, `src/*-rules.ts`, `src/rules/**` |
| `graph` | repository, service, datastore, data class, event, provider 관계를 graph edge로 출력한다. | 없음 | `src/architecture-graph*.ts` |
| `explain` | 진단 ID와 source proof를 사람이 고칠 수 있게 설명한다. | 없음 | `src/diagnostic-explain-report.ts` |
| `compliance` | 선택 repository의 계약 선언, 정적 검증, 구현·live 증거 상태를 분리해 report-only로 출력한다. | 없음 | `src/contract-compliance-report.ts`, `src/validation.ts` |
| `pack` | 특정 repo/task를 위한 bounded LLM task pack을 만든다. | 선택된 `--out`만 | `src/architecture-pack-report.ts` |
| `check-split` | split trigger와 repository registration drift를 점검한다. | 없음 | `src/split-rules.ts`, `src/cli.ts` |
| `diff` | base/head 사이의 catalog 핵심 ID와 진단 변화량을 비교한다. | 임시 snapshot만 | `src/architecture-diff-report.ts`, `src/git-architecture-snapshot.ts` |
| `doctor` | architecture root와 repository root의 읽기 가능성, Git 상태, validation readiness를 점검한다. | 없음 | `src/architecture-doctor-report.ts` |
| `normalize` | architecture registry를 정규화해 출력하거나 freshness check를 수행한다. | 선택된 `--out`만 | `src/architecture-normalize-report.ts`, `src/generated-output.ts` |
| `list repos` | repository catalog를 필터링해 출력한다. | 없음 | `src/architecture-list-report.ts` |
| `list services` | service catalog를 필터링해 출력한다. | 없음 | `src/architecture-list-report.ts` |

`validate`의 기본 `--scope global`은 `--repository`를 함께 주더라도 중앙 아키텍처 전체와 선택 저장소를 검증한다.

`validate --repository <path> --scope repository`는 기본적으로 스키마 사전 검사와 선택 저장소 입력을 사용하는 규칙만 실행한다. 전역 `catalog.*`·`service.*` 규칙과 아키텍처 fixture 검증은 실행하지 않는다. 사전 검사의 카탈로그 스키마·중복 ID·운영 자산 백업 참조 무결성과 선택 저장소의 `service.yaml` 스키마·참조·보안 경계 검사는 유지한다. 운영 자산의 검증일 경과·미래 검증일·도메인 만료 진단은 제외한다.

`--scope repository`에는 `--repository`가 필수다. 명시한 `--rule`·`--group`은 기본 규칙 선택을 대체하며, `--severity`만 지정하면 저장소 기본 범위 안에서 필터링한다. 전역 검증 결과는 `--scope global`로 확인한다.

`check-split`은 스키마 사전 검사 후 `catalog.splits`만 실행한다. 관련 없는 이벤트 스키마와 fixture는 읽지 않는다.

`doctor`는 한 번 생성한 `ValidationContext`를 카탈로그 로딩 확인·전체 검증·저장소 계약 확인에서 공유한다. 입력 로딩에 실패해도 재시도 없이 각 확인 결과를 오류로 보고한다.

`diff`의 `--base`와 `--head`는 비어 있지 않고 앞뒤 또는 제어 공백이 없으며 `-`로 시작하지 않는 Git revision이어야 한다. 현재 작업 트리를 뜻하는 `worktree`는 `--head`에서만 허용한다.

Git revision은 commit으로 한 번 확정한 뒤 `catalogs/`, `rules/`, `schemas/`, `fixtures/`, `docs/`, `adr/`, `ROADMAP.md`만 `ls-tree`·blob 조회 대상으로 삼는다. 검증기와 이벤트 호환성 비교가 사용할 파일만 임시 스냅샷에 기록하며, provenance의 입력·정책·스키마 해시는 메모리 Buffer에서 계산한다. v1 매니페스트 인코딩은 기존과 같고, worktree는 실제 파일을 해싱한 뒤 검증 종료 시 변경 여부를 다시 확인한다. 선택한 Git 입력에는 기존 파일 수·크기·경로·일반 blob 제약을 적용한다.

`--base`와 `--head`에 같은 Git ref 문자열을 지정하면 확정된 commit의 스냅샷·스키마 사전 검사·검증 결과를 공유한다. 양쪽 provenance에는 같은 commit과 입력 해시를 기록한다.

`diff`는 catalog 진단 외에 `schemas/events/*.vN.json`의 버전 호환성도 비교한다. 이미 공개된 같은 버전에서 필수 필드 집합, 기존 property, type, enum 허용값, const, `$ref`, 구조 조합 또는 검증 제약을 호환되지 않게 바꾸거나 기존 버전 파일을 삭제하면 `ZDP-EVENT-004`를 추가한다. 새 파괴적 버전은 `x-zdp-compatibility`에 직전 schema와 실제 소비자 migration Markdown을 연결해야 하며 누락하면 `ZDP-EVENT-005`를 추가한다. `--fail-on-new-error`가 켜져 있으면 두 진단 모두 exit `1`을 만든다.

## Side effect policy

- `validate`, `graph`, `explain`, `compliance`, `check-split`, `diff`, `doctor`, `list`는 source tree를 수정하지 않는다.
- `pack`과 `normalize`는 명시적인 output path가 있을 때만 쓴다.
- generated output path는 architecture root의 `generated/` 아래에 있어야 하며 symbolic link 또는 junction을 경유할 수 없다.
- generated output은 source of truth가 아니다. `zdp-architecture`의 docs, schemas, catalogs, rules, fixtures가 source다.

`compliance`는 `--repository`를 필수로 받는다. `service.yaml` 선언과 validation 결과는 현재 입력에서 계산하지만, 구현 증거 adapter와 revision/environment에 묶인 live evidence adapter가 없는 상태를 통과로 추정하지 않고 `unknown`으로 남긴다. report-only는 무변경을 뜻하며 validation error를 성공 exit code에 숨긴다는 뜻이 아니다.

## Command authority

에이전트 검증 실행은 root mustflow intent로 매핑한다. 대표 intent는 `VALIDATION.md`에 있다. README나 RUNBOOK의 raw package script는 사람을 위한 local alias이지 에이전트 권한이 아니다.
