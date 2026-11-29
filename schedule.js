/*
 * Pulse Calendar — 사진으로 받은 일정 데이터
 * ------------------------------------------------------------
 * version 숫자를 올리면 방문자 브라우저에 새 데이터가 한 번에 반영돼요.
 * 사이트에서 직접 수정·삭제한 일정은 다시 반영해도 그대로 유지돼요.
 *
 * events: { date:'YYYY-MM-DD', start:'HH:MM', end:'HH:MM', title:'...' }
 *         start를 비우면 종일 일정 (여러 날이면 endDate:'YYYY-MM-DD')
 * tasks : { title:'...', due:'YYYY-MM-DD' }  (due가 속한 주의 과제 목록에 들어가요)
 * 제목에 '목표' 또는 '달성'이 있으면 자동으로 폐기돼요.
 */
window.PULSE_DATA = {
  version: 0,
  events: [],
  tasks: []
};
