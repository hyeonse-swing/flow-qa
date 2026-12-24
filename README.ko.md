# Flow QA

[![npm 버전](https://img.shields.io/npm/v/%40ihyeon%2Fflow-qa?label=npm)](https://www.npmjs.com/package/@ihyeon/flow-qa) · [npm 패키지: @ihyeon/flow-qa](https://www.npmjs.com/package/@ihyeon/flow-qa)

[English](https://github.com/hyeonse-swing/flow-qa/blob/main/README.md) · **한국어**

사용자 플로우를 검토 가능한 테스트 케이스로 바꾸고, 실제 브라우저 실행 결과를 증거가 연결된 QA 리포트로 남기는 로컬 도구입니다. 플로우의 기대 결과가 모호하면 추측해 통과시키지 않고 질문과 차단 상태로 남깁니다.

Flow QA는 대상 URL만으로 단독 사용할 수 있으며, 다른 `@ihyeon` 패키지들과 함께 연계해 쓰는 구성은 [@ihyeon QA Suite 호환 허브](https://qa.hyeonse.dev/?lang=ko)에서 확인할 수 있습니다.

CLI와 `127.0.0.1` 전용 웹 UI를 제공합니다. UI는 영어로 시작하며 상단 언어 전환에서 한국어를 선택할 수 있습니다. 선택은 이 브라우저에 저장됩니다. 테스트 대상의 URL과 화면 계약을 사용하며 앱 소스 또는 데이터베이스 접근은 필수가 아닙니다. 설치 없이 구조를 보려면 [아키텍처](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/architecture.md)와 [UI 안내](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md)를 참고하세요.

![로컬 데모 화면](https://raw.githubusercontent.com/hyeonse-swing/flow-qa/main/docs/media/flow-qa-demo.png)


## 로컬 데모 시작

Node.js `^22.22.3 || ^24.8.0 || >=26.0.0`을 지원합니다(최신 보안 패치인 `22.23.5+`, `24.22.3+`, `26.13.1+` 사용을 권장해요). 브라우저는 첫 웹 실행 전에 설치합니다.

```sh
npm install -g @ihyeon/flow-qa
flow-qa browser install
flow-qa ui --demo
```

기본 설치에는 웹 실행기와 로컬 UI에 필요한 핵심 의존성만 포함됩니다. 네이티브 모바일 실행(`npm install @e2e-dev/mobile@0.12.5 agent-device@0.21.35`)이나 AI 에이전트 `act`/`assertAgent` 단계 실행(`npm install ai @ai-sdk/openai-compatible`)이 필요할 때만 선택 피어 패키지를 추가로 설치하면 됩니다(전역 CLI 설치 시 `-g` 옵션으로 함께 설치).

출력된 로컬 UI 주소에서 **케이스 보관함 → 예제 불러오기 → 검토 → 실행** 순서로 진행합니다. 데모 앱과 별도 작업 공간이 함께 시작되며 API 키가 필요하지 않습니다. 결과는 현재 디렉터리의 `.flowqa/ui-demo-en/`에 저장됩니다. 기존 한국어 데모 데이터는 별도로 유지되며, 언어 전환은 예제·사용자 문장을 자동 번역하지 않습니다. 문제가 있으면 `flow-qa browser install --with-deps`로 Chromium의 시스템 의존성을 설치할 수 있습니다. 자세한 화면 동작은 [UI 안내](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md)에 있습니다.

Flow QA를 설치하기 전에 Node 자체도 최신 보안 패치로 유지하는 것이 좋아요. npm 패키지 업데이트만으로 실행 중인 Node가 패치되지는 않습니다. 권장 보안 패치는 [2026년 11월 11일 Node 보안 릴리스](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases/)를 기준으로 하며 Node 23·25는 지원하지 않습니다. nvm을 쓴다면 `nvm install 24.22.3`, `nvm use 24.22.3`을 실행하고 이미 실행 중인 Flow QA를 재시작하세요.

소스에서 개발하거나 검증을 재현하려면 `.nvmrc`에 지정된 Node 24 LTS를 사용합니다(nvm: `nvm install`, `nvm use`).

```sh
npm ci
npx playwright install chromium
npm run ui:demo
npm run check
npm run demo:smoke
```

`demo:smoke`는 정상 케이스, 의도적으로 실패하는 assertion, 앱 접속 불가를 실제 Chromium으로 확인합니다. 모델 호출 품질이나 외부 서비스 인증은 이 검사 범위에 포함되지 않습니다. 패키지 검증과 공개 절차는 [릴리스 기록](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/releases.md)에 따로 적습니다.

## 내 서비스 연결

AI 도우미와 사용할 때는 패키지에 포함된 [Flow QA 스킬](skills/flow-qa/SKILL.md)과 [AI 사용 안내](docs/ai.md)를 참고하세요. 프로젝트에 설치한 뒤 `mkdir -p .agents/skills && cp -R node_modules/@ihyeon/flow-qa/skills/flow-qa .agents/skills/flow-qa`로 폴더 전체를 복사하고, 도우미에게 특정 플로우에 `flow-qa` 스킬을 사용하도록 요청할 수 있습니다. 참조 파일도 함께 복사되며 [llms.txt](llms.txt)에서 안내 문서를 찾을 수 있습니다. 로컬 설치의 CLI는 `npx --no-install flow-qa --help`로 확인합니다.

테스트용 작업 공간에서 시작합니다. 연결한 앱에 실제 클릭과 입력이 발생하므로 테스트 환경과 데이터를 사용하세요.

```sh
flow-qa init my-qa
flow-qa connect preview --url https://preview.example.test --workspace my-qa
flow-qa ui --workspace my-qa
```

CLI만으로도 `flow-qa validate cases/my-flow.json --workspace my-qa`, `flow-qa generate cases/my-flow.json --workspace my-qa`, `flow-qa run cases/my-flow.json --target preview --workspace my-qa` 순서로 사용할 수 있습니다. `flow-qa --help`는 전체 명령을 보여줍니다. 대상과 모델 서버는 HTTPS를 사용하며 HTTP는 루프백 주소에서만 허용합니다.
생성된 테스트 제목은 `[ID] 제목` 전체를 NFC 정규화한 후 UTF-8로 최대 512바이트까지 지원해요. 검증에서 제목 길이 오류가 나오면 케이스 제목이나 ID를 줄이세요.

CLI 제품 문구는 영어가 기본이며 `--lang en|ko`가 선택적 환경 변수 `FLOW_QA_LANG`보다 우선합니다. 저장된 리포트 파일은 영어 제품 문구와 기존 상태 코드를 유지하고, UI에서는 선택한 언어의 제품 라벨로 Markdown 리포트를 내려받을 수 있습니다.

`flows/my-flow.md`에는 시작 상태, 행동, 화면 요소, 기대 결과를 적습니다. 모델 없이 설계 프롬프트를 생성해 기존 AI에 전달하려면 `flow-qa plan flows/my-flow.md --prompt-only --workspace my-qa`를 실행합니다. 응답을 `cases/my-flow.json`에 저장한 뒤 검토하고 검증합니다. OpenAI 호환 모델을 직접 연결할 때는 다음처럼 설계 모델을 설정합니다.

```sh
flow-qa model planner --url http://localhost:11434/v1 --model your-model-id --workspace my-qa
flow-qa plan flows/my-flow.md --workspace my-qa
```

인증이 필요하면 모델 설정에 `--key-env FLOW_QA_API_KEY`를 추가하고 실행 환경에 그 값을 제공하세요. 설정 파일에는 환경 변수 이름만 저장합니다. 플로우 문서는 지정한 설계 모델 서버로 전송됩니다. 브라우저의 자연어 조작 `act` 또는 모델 판정 `assertAgent`를 쓰려면 도구 호출·이미지 입력을 지원하는 **별도** `agent` 모델 설정과 선택 AI 런타임 패키지(`npm install ai @ai-sdk/openai-compatible`)가 필요합니다. 고정된 클릭·입력·검증 단계와 OpenAI 호환 `plan` 호출은 선택 AI 패키지 없이 실행됩니다.

`flow-qa doctor --workspace my-qa`로 로컬 의존성과 모델 인증용 환경 변수의 설정 여부를 확인할 수 있습니다. 키 값은 출력하지 않고 모델 서버도 호출하지 않습니다. 환경 변수가 있어도 실제 인증 성공을 확인한 것은 아닙니다.

검토한 웹 케이스를 **자체 브라우저 도구가 있는 외부 코딩 에이전트**에게 맡기려면 `flow-qa agent-handoff cases/my-flow.json --target preview --workspace my-qa`를 실행합니다. 생성된 비공개 폴더와 `AGENT_PROMPT.md`를 전달하세요. 초기 상태는 `not-run`이며, 독립적으로 읽을 수 있는 JSON 계약과 결과 양식이 들어갑니다. 묶음을 만드는 과정에서 모델이나 `e2e`를 호출하지 않습니다. 에이전트가 관찰 내용과 증거 파일을 돌려주면 `flow-qa agent-review <폴더> <result.json>`으로 형식과 참조를 검사합니다. 관찰 기록은 기존 엔진 실행 리포트와 구분합니다. 자세한 내용은 [전달 안내](docs/agent-handoff.md)에 있습니다.

## 선택한 케이스만 실행

`0.4.0`부터 **시나리오 → 검토 후 실행 → 실행할 케이스**에서 필요한 케이스만 고를 수 있습니다. 처음에는 모두 선택됩니다. 선택을 바꾸면 검토 확인을 다시 해야 하며, 저장한 원본 케이스 파일은 그대로 유지됩니다. 다른 케이스를 준비 단계로 자동 실행하지 않으므로 각 케이스에 필요한 시작 상태를 직접 구성하세요.

CLI에서는 `flow-qa run cases/task-flow.json --target demo --case TC-001 --case TC-003`처럼 ID를 반복합니다. `--case`를 생략하면 전체를 실행합니다. 부분 실행의 통과는 선택한 케이스에만 해당하며, 보고서와 비교 화면에도 선택 범위를 표시합니다. 자세한 동작은 [UI 가이드](docs/ui.md#run-selected-cases)를 참고하세요.

재실행 목록은 보고서에 저장된 종료 시각과 시작 시각 순으로 표시합니다. `flow-qa rerun <실행 폴더> --dry-run`으로 등록된 대상과 실패 케이스 ID를 미리 볼 수 있습니다. 미리보기에서는 대상 요청과 새 보고서 생성이 발생하지 않습니다.

`0.5.0`부터 상세 보고서에서 **실패·오류 케이스 준비**를 누르면 실행 당시와 같은 저장된 케이스를 불러와 `실패`와 `실행 오류`만 선택합니다. 준비 후 케이스와 대상을 다시 검토하고 직접 실행하세요. 케이스·원본 파일이 없거나 바뀌었으면 준비를 중단하며, 실행 대상이 없거나 바뀌었으면 다시 선택해야 합니다. 자세한 동작은 [실패 케이스 준비](docs/ui.md#prepare-failed-cases)를 참고하세요.

준비한 케이스 정의·대상·선택 케이스 그대로 실행하면 새 보고서에 원본 실행 ID가 남습니다. 상세 보고서에서 원본을 열거나 두 결과를 바로 비교할 수 있습니다. 이 조건을 변경해 실행하면 독립 실행으로 저장합니다. 원본 보고서가 삭제돼도 새 보고서는 읽을 수 있으며 원본이 없다는 상태를 표시합니다.

원본 보고서의 **이 실행의 재실행 찾기**를 누르면 저장된 전체 기록에서 직접 연결된 재실행을 찾습니다. 오래된 결과는 **더 불러오기**로 열고, **전체 실행 보기**로 연결 조건을 해제할 수 있습니다.

CLI에서는 `flow-qa reruns .flowqa/runs/<원본-실행-ID> --workspace my-qa --lang ko`로 원본에서 직접 시작한 재실행의 상태와 저장 폴더를 찾습니다. 목록에 나온 폴더는 같은 `--workspace`의 `flow-qa report`에 넘기거나 원본 폴더와 함께 `flow-qa compare`에 넘길 수 있습니다. 불완전한 기록은 목록에서 제외합니다.

`flow-qa rerun .flowqa/runs/<원본-실행-ID> --workspace my-qa --lang ko`를 실행하면 원본에서 실패·실행 오류가 난 케이스만 원래 등록한 대상에 다시 실행합니다. 새 보고서에 원본 실행 ID가 남으므로 `reruns`와 `compare`에서 결과 변화를 볼 수 있습니다. 실패·오류 케이스가 없으면 새 실행을 만들지 않고 안내와 함께 정상 종료합니다. 저장된 케이스·원본 플로우·대상이 바뀌었다면 실행 전에 중단합니다. 각 케이스에는 독립적인 시작 상태가 필요합니다.

재실행할 케이스 JSON은 `cases/checkout/refunds.json`처럼 작업 공간의 `cases/` 아래에 저장하세요. CLI와 UI 케이스 보관함은 최대 16 MiB의 파일을 읽을 수 있습니다. 전체 실행과 부분 재실행의 명세 해시와 대상이 같으면 `compare`는 두 보고서에 있는 케이스의 단계 차이를 보여 주고 미선택 케이스를 미포함으로 표시합니다.

`0.8.0`부터 **상세 보고서**에서 케이스·오류 내용을 검색하고 상태별로 좁히거나 **실패·오류만** 볼 수 있습니다. **시도 2회 이상만 보기**(0.8.7)를 켜면 여러 번 시도한 케이스만 표시합니다. 표시 건수와 보고서 전체 케이스 수를 구분하며, Markdown·JSON 다운로드와 실패·오류 재실행 준비는 보고서 전체 범위를 유지합니다. 필터에 맞는 ID만 화면 순서대로 저장하려면 **표시된 케이스 ID 다운로드**(0.8.6)를 선택하세요. 자세한 동작은 [보고서 케이스 탐색](docs/ui.md#explore-cases-in-a-report)을 참고하세요.

## 실행 결과 비교

`0.6.0`부터 **실행 기록**에서 저장된 전체 보고서를 스위트 ID·실행 ID·대상 이름으로 검색하고 실행 상태로 함께 좁힐 수 있습니다. 결과는 50건씩 표시하며 **더 보기**로 이전 기록을 불러옵니다. **실행 기록 새로고침**은 검색·상태 조건을 유지한 채 목록을 갱신합니다. 오래된 보고서도 다운로드와 실패 케이스 준비를 사용할 수 있습니다. `0.7.0`부터 각 기록의 **기준으로 선택**·**현재로 선택**으로 이전 실행끼리 비교할 수 있으며, 검색이나 새로고침 후에도 선택을 유지합니다. 자세한 동작은 [기록 검색·페이지 조회](docs/ui.md#search-run-history)를 참고하세요.

**실행 기록 → 실행 2건 비교**에서 같은 스위트와 대상의 두 기록을 선택하면 통과→실패, 실패→통과, 그 외 상태 변경, 동일 상태, 추가·누락 케이스를 확인할 수 있습니다. 분류별로 보거나 전체 비교를 Markdown·JSON으로 내려받으세요. 테스트 내용 변경과 불완전한 실행은 별도로 표시하며, 상태 변화만으로 제품 버그의 발생·해결을 확정하지 않습니다. 자세한 동작은 [UI 가이드](docs/ui.md#compare-two-runs)를 참고하세요.

`0.10.0`부터 같은 정의의 두 실행은 마지막 시도끼리 원본 단계의 **마지막 공통 성공**과 **첫 결과 차이**를 표시합니다. 이후 실행되지 않은 단계는 `미실행`으로 나타납니다. 예전 보고서처럼 원본 단계 연결 근거가 없으면 이유를 표시하고 케이스 상태 비교를 계속 볼 수 있습니다.

## 여러 환경을 오가는 QA

`flow-qa journey`로 등록한 웹·모바일 대상을 한 케이스에서 순서대로 검증할 수 있어요. 보고서에는 실패한 대상과 단계, 이후 미실행 구간이 남습니다. `--record`로 화면을 함께 저장한 뒤 `suite.json`과 `qa-report.json`만 Demo Video에 넘기면 영어 또는 한국어 자막 MP4가 만들어져요. [케이스 형식과 실행 명령](docs/journeys.md)

## 모바일 대상

`0.2.0`부터 사용자가 직접 설정하는 iOS·Android 대상을 지원합니다. 시나리오 화면에서 **모바일**을 선택하면 앱을 정하기 전에도 케이스를 준비할 수 있습니다. 이후 **연결 설정**에서 플랫폼·설치된 앱의 번들/패키지 ID·기기를 등록하고 실행할 때 선택합니다. 설정 저장은 앱 설치나 테스트 실행을 시작하지 않습니다.

모바일 케이스 설계·검증·생성·대상 등록은 기본 설치만으로 동작합니다. 실제 모바일 실행 전에는 선택 모바일 피어 패키지를 설치하세요(`npm install @e2e-dev/mobile@0.12.5 agent-device@0.21.35`, 전역 CLI 설치 시 `-g` 사용).

CLI에서는 `plan flow.md --platform mobile --prompt-only`로 준비하고, `connect my-ios --platform ios --bundle-id com.example.app --device "QA iPhone"`으로 연결합니다. 예시의 앱과 기기 이름은 본인 환경으로 바꾸세요. 기존 웹 대상과 케이스도 유지됩니다. 준비 환경과 모바일 단계·검증 범위는 [모바일 가이드](docs/mobile.md)를 참고하세요.

iPhone 시뮬레이터의 세로 화면에서 320×480 레거시 앱에 상하 여백이 생기면, Flow QA는 요소의 탭 위치를 실제 화면 좌표로 보정합니다. 전체 화면 앱은 기존 요소 탭을 사용합니다. 탭 다음 단계에서 실제 상태 변화를 확인할 수 있습니다.

## 설계 원칙과 결과 해석

- 케이스는 요구사항 ID와 명시적인 assertion을 가집니다. `open`, `click`, `fill`, `act`, `assertVisible`, `assertText`, `assertUrl`, `assertAgent` 등 허용된 단계만 스키마로 검증해 컴파일합니다. 모델 응답의 임의 JavaScript나 shell 명령은 실행하지 않습니다.
- 확인되지 않은 전제는 `questions`에 남기고 해당 케이스를 차단합니다. `preconditions`는 설명이며 계정·재고·로그인 상태를 자동 준비하지 않습니다.
- 생성된 케이스는 원본 플로우의 해시를 기록합니다. 원본이 바뀌면 검증·생성·실행을 멈추고 다시 설계하도록 합니다. 생성과 실행은 별도 동작이며 입력 변경만으로 모델을 호출하지 않습니다.
- 실행마다 `.flowqa/runs/<run-id>/`에 새 리포트와 엔진 결과를 만듭니다. `qa-report.json`과 `qa-report.md`는 통과, 실패, 재시도 후 통과, 차단, 오류, 미실행을 구분합니다. assertion 실패는 관찰 결과이며 제품 버그 확정은 아닙니다.
- 취소한 실행은 중단으로 기록합니다. UI의 생성 취소는 늦게 도착한 응답을 반영하지 않지만 모델 제공자의 처리나 과금 취소를 보장하지 않습니다. 엔진의 토큰·추정 비용만 표시하며 전체 비용 상한은 없습니다.

### 공유와 녹화, 외부 모델

공유할 때는 `qa-report.share.json`, `flow-qa report <실행 폴더>`의 기본 출력, UI의 공유용 다운로드를 사용하세요. 작성자가 정한 ID, 판정과 단계 상태가 남습니다. 케이스 모음·대상·케이스 ID에는 개인정보를 넣지 마세요. `flow-qa report <실행 폴더> --private`로 로컬 상세 기록을 열고, Demo Video나 재실행 도구에는 로컬 `suite.json`과 `qa-report.json`을 사용합니다.

스크린샷은 기본 설정에서 꺼져 있습니다. 검토한 테스트 화면에서만 `flow-qa run … --failure-screenshots` 또는 `runSuite({ …, failureScreenshots: true })`를 사용하세요. 엔진은 알려진 보안 필드를 가립니다. 일반 문구로 표시된 이름·주소는 스크린샷·녹화·진단 기록에 남을 수 있습니다. `journey --record`를 지정하면 로컬 원본 `qa-report.json`에 영상이 저장됩니다. 합성 계정과 데이터를 사용하고 영상을 공유하기 전에 전체 화면을 확인하세요.

비공개 스냅샷, 증거, 로그와 영상은 `.flowqa/runs/`, `.flowqa/journeys/` 또는 여정 실행 시 직접 지정한 `--out` 폴더에서 확인할 수 있습니다. Git과 공유 CI 아티팩트, 클라우드 동기화에서 제외하세요. 보관 기간을 정하고 기간이 지나면 실행 폴더 전체와 복사본·백업을 삭제하세요. 로컬 기록은 직접 삭제할 때까지 남습니다.

설계 모델을 연결하면 플로우의 기능 설명과 정제된 설계 프롬프트를 전송합니다. 코드 블록, 일반적인 식별 정보, 링크의 인증값과 쿼리·프래그먼트를 줄입니다. `flow-qa plan … --prompt-only`로 전달 내용을 확인하고 합성 데이터를 사용하세요. 자연어 `act`와 `assertAgent`는 화면 텍스트나 이미지를 실행 모델에 보낼 수 있습니다. 검토한 테스트 작업공간에서 `FLOWQA_ALLOW_AGENT_PAGE_DATA=1` 또는 `runSuite`의 `allowAgentPageData: true`로 허용하고 제공업체의 보관 설정을 확인하세요.

![실제 세 케이스 실행 결과](https://raw.githubusercontent.com/hyeonse-swing/flow-qa/main/docs/media/flow-qa-report.png)

화면 설정은 브라우저에 저장하고 탭 간에 동기화합니다. 저장소를 사용할 수 없으면 현재 탭에만 적용된다는 안내가 나타나며, 이후 설정 변경이나 초기화가 정상 저장되면 안내가 사라집니다.

## 프로그래매틱 API

`0.15.0`부터 `@ihyeon/flow-qa`는 TypeScript 타입 선언(`.d.ts`)이 포함된 프로그래매틱 진입점을 제공해요. 지원 Node.js(`^22.22.3 || ^24.8.0 || >=26.0.0`)에서 ESM `import`와 CommonJS `require('@ihyeon/flow-qa')`를 모두 사용할 수 있어요.

```ts
import {
  validateSuite,
  parseSuite,
  compileSuite,
  runSuite,
  readSavedReport,
  prepareRerunSelection,
  compareReports,
  renderMarkdown,
} from '@ihyeon/flow-qa';

const result = validateSuite(unknownJson);
if (result.ok) {
  const script = compileSuite(result.suite);
}
```

`@ihyeon/flow-qa`를 import하는 것만으로는 Playwright, `e2e`, 모바일 런타임, 모델 패키지를 미리 불러오지 않아요. `parseConfig`, `validateConfig`, `initWorkspace`, `readConfig`, `writeConfig`, `readSuite`, `verifySuiteSource`, `selectCases`, `runJourney`, `compareCaseSteps`, `renderComparisonMarkdown`, `buildPlanningPrompt`, `planFlow`, `createAgentHandoff`, `reviewAgentHandoff`도 함께 내보내요.

## 호환성

- **Node.js**: `^22.22.3 || ^24.8.0 || >=26.0.0`을 지원해요(CI에서 각 최소 버전과 `24.22.3`, `26.13.1`을 검증하며, 더 낮은 22.x·24.x 버전은 `e2e`와 `@e2e-dev/mobile`의 엔진 하한 때문에 제외되고 홀수 메이저 23·25는 지원하지 않아요). 최신 보안 패치(`22.23.5+`, `24.22.3+`, `26.13.1+`) 사용을 권장해요.
- **OS**: Linux(`ubuntu-latest`), macOS(`macos-latest`), Windows(`windows-latest`)를 CI에서 검증해요. 세 OS 모두에서 전체 단위·CLI·API 테스트, Chromium 웹 실행, 단계별 비교(`stepComparison`), 패키지 설치를 검증해요.
- **모듈 형식**: CLI(`flow-qa`), ESM `import`, CommonJS `require('@ihyeon/flow-qa')` 및 TypeScript `.d.ts` 타입 선언을 지원해요.
- **브라우저**: 웹 실행은 `flow-qa browser install`로 설치한 Playwright Chromium을 사용해요(Linux에서 시스템 라이브러리가 부족하면 `--with-deps` 추가). 하위 `e2e` 엔진이 플랫폼별 네이티브 `oxc` 바인딩을 전이 `optionalDependencies`로 설치하므로 `--omit=optional` 옵션은 사용하지 마세요.
- **iOS / Android**: iOS 시뮬레이터는 macOS의 Xcode(`xcrun simctl`)와 대상 앱이 설치된 부팅 상태 시뮬레이터가 필요해요. Android 에뮬레이터는 Android SDK Platform-Tools(`adb`)와 대상 앱이 설치된 부팅 상태 에뮬레이터가 필요해요. Flow QA는 실행 전 준비 상태만 확인하며 SDK·기기·앱을 자동 설치하지 않아요.
- **미검증 범위**: 실제 iOS/Android 실기기, Firefox/WebKit 브라우저, 외부 인증 서비스의 실운영 환경, 원격 모델 응답 품질.

## 구현과 출처

Flow QA가 구현한 부분은 플로우·케이스 스키마, 설계 모델 연결, 컴파일, 실행 조율, 결과 해석과 로컬 UI입니다. 실제 브라우저 테스트 엔진은 [tester-army/e2e](https://github.com/tester-army/e2e)와 관련 패키지를 의존성으로 사용합니다. UI는 [Hyeonse Design System](https://github.com/hyeonse-swing/hyeonse-design-system)의 스타일 토큰과 선호 설정 유틸을 사용하며 화면 구성은 이 프로젝트에서 작성했습니다. [제3자 고지](https://github.com/hyeonse-swing/flow-qa/blob/main/THIRD_PARTY_NOTICES.md)와 [아키텍처](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/architecture.md)에 경계를 자세히 적었습니다.
