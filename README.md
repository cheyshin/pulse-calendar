# Pulse Calendar

바쁜 정도에 따라 색이 변하는 반응형 달력. 배포 주소: https://pulse-calendar.pages.dev/

## 기능
- 바쁨 히트맵: 일정 시간에 따라 녹색 → 노랑 → 빨강, 날짜 칸을 반투명 단색으로 칠함
- 계정(회원가입/로그인): 일정은 계정별로 서버(D1)에 저장되고 다른 계정은 접근 불가. 비밀번호는 PBKDF2 해시로 저장
- 사진 업로드 → AI(Claude)가 일정·과제를 읽어 검토 화면에 표시 → 고친 뒤 한 번에 반영 (계정당 하루 20회)
- 일정 직접 수정(✎)·삭제
- 날짜 클릭 → 한 문장 요약 팝업(타이핑 애니메이션), 직접 한 줄 메모 가능
- 05–21시 시간별 타임라인: 일정 / 운동 / 공부 모임 색 구분, 평일 09–11 수영 + 11–12 점심, 아침·저녁 자동 배치
- 빈 시간에 독서 · AI 코딩 · 일본어 · 영어를 주간 누적 기준으로 균형 있게 추천
- 개인 시간 지킴이: 평일 평균 개인 시간 4시간 미만이면 경고 + 줄일 운동 제안
- 네이버 캘린더 .ics 가져오기, 제목에 ‘목표’·‘달성’이 들어간 일정은 폐기(사진 인식도 동일)
- 주간 과제 체크리스트: 체크하면 사라지고 진행률 표시
- three.js 3D 배경, 3D 틸트, 애니메이션, 모바일 대응

## 구조
- `public/index.html` — 사이트(프런트엔드)
- `functions/api/[[path]].js` — API: 회원가입·로그인·데이터 저장·사진 인식
- `schema.sql` — D1 테이블
- `wrangler.toml` — Cloudflare 설정(D1 바인딩)

## 배포 (Cloudflare Pages)
```
npm install
npx wrangler@3.114.0 pages deploy
```
사진 인식을 켜려면 Anthropic API 키를 서버 비밀값으로 등록합니다(키는 서버에만 저장되고 방문자에게 노출되지 않음):
```
npx wrangler@3.114.0 pages secret put ANTHROPIC_API_KEY --project-name pulse-calendar
```
