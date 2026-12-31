# AI 런처

원형 런처에서 ChatGPT, Claude, Grok, Gemini를 열고 같은 질문을 최대 4곳에 보내 답변을 비교하는 Windows 앱입니다.

## 설치
1. GitHub의 **Actions → Windows build**에서 가장 최근의 성공한 실행을 엽니다(GitHub 로그인 필요).
2. 아래쪽 **AI-Launcher-Windows**를 내려받아 압축을 풉니다.
3. 설치 없이 쓰려면 `AI-Launcher-Portable-*.exe`, 설치하려면 `AI-Launcher-Setup-*.exe`를 실행합니다.

코드 서명이 없어 Windows 보안 경고가 나올 수 있습니다.

## 사용
- **AI 버튼**: 앱 안에서 공식 페이지를 엽니다. AI마다 처음 한 번 로그인하세요.
- **공용 질문**: 질문을 쓰고 AI를 고른 뒤 `보내기`(Ctrl+Enter)를 누릅니다.
- **Claude**: 질문이 복사됩니다. Claude 입력창에서 Ctrl+V, Enter를 누르세요. 약관이 자동화된 접근을 금지하므로 앱이 대신 입력하지 않습니다.
- **구글 로그인이 막힐 때**: 이메일로 로그인하거나, 설정에서 여는 곳을 `Chrome`으로 바꾸세요.

자동 전송은 각 서비스 약관에 따라 제한될 수 있습니다. 설정에서 AI마다 전송 방식을 바꿀 수 있습니다.

로그인 정보와 설정은 이 PC에만 저장되며, 앱은 답변을 수집하거나 저장하지 않습니다.

## 개발
Node.js 22.12 이상이 필요합니다.

```bash
npm install
npm start
```

- `npm test`: 단위 테스트
- `npm run test:e2e`: 모의 AI 페이지로 실제 앱을 실행하는 테스트(openssl 필요)
- `npm run dist`: Windows 실행 파일 만들기

AI 사이트 화면이 바뀌어 자동 입력이 안 되면 `src/main/sites.js`의 선택자를 고칩니다. 기획 내용은 `docs/`에 있습니다.
