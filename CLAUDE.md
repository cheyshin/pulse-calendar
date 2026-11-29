# Pulse Calendar — 작업 원칙

## 배포 · 데이터 원칙
- 기존 Cloudflare Pages 프로젝트 `pulse-calendar`와 서비스 URL `https://pulse-calendar.pages.dev`를 유지한다.
- 기존 D1 DB `pulse-calendar-db`(wrangler.toml의 database_id)와 회원정보 · 일정 데이터를 유지한다.
- 수정 후에는 기존 프로젝트에 재배포한다: `npx wrangler@3.114.0 pages deploy` (main 브랜치 = Production). 배포할 때 GitHub main에도 push한다.
- 새로운 프로젝트 생성, URL 변경, DB 초기화(스키마 재생성 · 데이터 삭제 포함)는 반드시 사용자 승인 후 진행한다.
- 요청하지 않은 기존 기능과 디자인은 유지한다.

## 참고
- 배포할 때마다 `https://<해시>.pulse-calendar.pages.dev` 형태의 배포별 미리보기 주소가 새로 생기지만, 서비스 주소는 항상 `https://pulse-calendar.pages.dev`이다. 사용자에게는 서비스 주소를 안내한다.
