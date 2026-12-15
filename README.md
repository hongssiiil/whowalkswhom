# Who Walks Whom?

첫 화면의 “현재 어떤 고민을 하고 있나요?”에 고민을 입력하면 Google Gemini API가 실행 계획을 생성합니다. 추가 메시지로 수정한 뒤, 다섯 갈림길을 직접 걸으며 선택할 수 있습니다.

AI는 갈림길 이름과 질문, 각 갈림길의 세 선택지, 장점과 감수할 점, 안정·성장·자율·관계 각각에 맞는 추천 및 이유를 생성합니다. 산책에서 고른 가치에 따라 해당 추천이 표시됩니다. 생성에 실패하면 오류와 재시도를 안내하며 미리 작성된 계획으로 대체하지 않습니다.

## 배포

GitHub main의 변경사항은 연결된 Vercel 프로젝트에 배포됩니다. 정적 화면은 `dist/`, 서버 함수는 `api/plan.js`입니다.

Vercel 프로젝트의 Environment Variables에 `GEMINI_API_KEY`를 Secret으로 추가하세요. 값에는 Google AI Studio에서 발급한 키를 넣고 Production 환경에 적용하세요. 키를 저장소에 넣지 마세요.

키 선택 순서는 `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `open_ai_key`, `OPENAI_API_KEY`입니다. 마지막 두 이름은 이미 Google 키를 저장한 사용자를 위한 이전 설정 호환용이며, `sk-`로 시작하는 OpenAI 키는 호환 대상에서 제외합니다. 새 설정에는 `GEMINI_API_KEY`를 사용하세요.

선택 변수 `GEMINI_MODEL`의 기본값은 `gemini-3.8-flash`입니다. `OPENAI_MODEL`은 사용하지 않습니다. 환경 변수 변경은 새 배포부터 적용됩니다.

서버는 Gemini `generateContent` API에 JSON 스키마로 계획을 요청하고, 갈림길 5개·선택지 3개 및 추천 이유를 검증합니다. API 키는 서버에서만 읽으며 브라우저 응답이나 로그에 기록하지 않습니다.

## 데이터

고민과 후속 대화, 이전 생성 계획은 응답 생성을 위해 서버를 거쳐 Google Gemini API로 전달됩니다. 이 앱은 대화를 데이터베이스나 브라우저 저장소에 저장하지 않습니다. 새 대화를 시작하거나 새로고침하면 사라집니다.

## 검증

`npm test`로 Gemini 요청 형식, 기존 키 이름 호환, 응답 검증, 오류 처리와 채팅에서 산책으로 이어지는 흐름을 확인합니다. 외부 API는 모의 응답으로 검사하며 실제 키나 유료 요청을 사용하지 않습니다.
