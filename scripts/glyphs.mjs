// Builds web/glyphs.json – the built-in key icons – from a curated subset of Lucide
// (https://lucide.dev, ISC licence). The JSON is committed, so normal builds don't need Lucide.
//
// To refresh or add icons:
//   npm pack lucide-static && tar -xzf lucide-static-*.tgz
//   node scripts/glyphs.mjs ./package
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, 'icons'))) {
  console.error('usage: node scripts/glyphs.mjs <path to an unpacked lucide-static package>');
  process.exit(1);
}

const GROUPS = [
  ['edit', '편집·파일', 'Edit & files', 'copy clipboard clipboard-paste clipboard-check scissors undo-2 redo-2 save pencil eraser type bold italic underline search replace text-cursor-input list list-checks quote file file-text files folder folder-open folder-plus download upload trash-2 archive paperclip link link-2 external-link share-2 printer'],
  ['media', '미디어', 'Media', 'play pause circle-play circle-pause square skip-back skip-forward rewind fast-forward repeat repeat-1 shuffle music music-2 music-4 list-music disc-3 radio podcast headphones speaker'],
  ['audio', '소리', 'Sound', 'volume volume-1 volume-2 volume-x mic mic-off mic-vocal audio-lines audio-waveform bell bell-off bell-ring megaphone ear ear-off'],
  ['stream', '방송·영상', 'Streaming & video', 'video video-off camera camera-off webcam circle-dot radio-tower cast screen-share screen-share-off monitor monitor-up monitor-off tv film clapperboard aperture image images scan-face sparkles wand-sparkles message-square message-circle messages-square users user user-plus hand hand-heart heart thumbs-up thumbs-down smile laugh party-popper gift star trophy crown flame zap coffee'],
  ['system', '시스템', 'System', 'lock lock-open power power-off moon sun sun-dim sun-medium settings settings-2 sliders-horizontal terminal square-terminal code code-xml braces bug cpu hard-drive memory-stick wifi wifi-off bluetooth battery battery-charging keyboard mouse mouse-pointer-click command option laptop monitor-smartphone smartphone app-window layout-grid layout-dashboard panel-left columns-2 maximize minimize maximize-2 minimize-2 expand shrink scan crop'],
  ['apps', '앱·생활', 'Apps & life', 'globe house compass map map-pin navigation mail send inbox calendar calendar-days clock timer alarm-clock hourglass notebook notebook-pen sticky-note book-open bookmark newspaper rss shopping-cart credit-card wallet dollar-sign banknote chart-column chart-line chart-pie activity trending-up calculator cloud cloud-upload cloud-download database server git-branch git-commit-horizontal git-pull-request git-merge box package rocket briefcase building-2 graduation-cap gamepad-2 joystick dice-5 puzzle palette brush pen-tool layers bot brain lightbulb target flag key shield shield-check fingerprint eye eye-off ghost skull cat dog leaf pizza beer utensils car plane phone phone-off phone-call'],
  ['symbols', '화살표·기호', 'Arrows & symbols', 'arrow-left arrow-right arrow-up arrow-down arrow-big-left arrow-big-right chevron-left chevron-right chevrons-left chevrons-right corner-up-left undo redo refresh-cw rotate-ccw rotate-cw log-in log-out plus minus x check circle-check circle-x circle-plus circle-minus info circle-alert triangle-alert circle-help hash at-sign percent asterisk ellipsis grip square-check toggle-left toggle-right circle triangle hexagon diamond'],
];

// Korean search words for the editor's icon search.
const KO = {
  copy: '복사', clipboard: '클립보드', 'clipboard-paste': '붙여넣기', scissors: '자르기 오리기', 'undo-2': '실행취소 되돌리기',
  'redo-2': '다시실행', save: '저장', pencil: '연필 편집 수정', search: '검색 찾기', 'trash-2': '삭제 휴지통', folder: '폴더',
  'folder-open': '폴더 열기', download: '다운로드 받기', upload: '업로드 올리기', file: '파일', 'file-text': '문서 파일',
  link: '링크', 'external-link': '링크 열기', printer: '프린터 인쇄', play: '재생', pause: '일시정지 멈춤', square: '정지 네모',
  'skip-forward': '다음 곡', 'skip-back': '이전 곡', shuffle: '셔플 섞기', repeat: '반복', music: '음악 노래', headphones: '헤드폰 이어폰',
  volume: '볼륨 스피커', 'volume-1': '볼륨 작게 줄이기', 'volume-2': '볼륨 크게 소리', 'volume-x': '음소거', mic: '마이크',
  'mic-off': '마이크 끄기 음소거', bell: '알림 종', 'bell-off': '알림 끄기', megaphone: '공지 확성기', video: '비디오 카메라 영상',
  'video-off': '카메라 끄기', camera: '카메라 사진 캡처 스크린샷', 'circle-dot': '녹화 레코드', 'radio-tower': '방송 라이브 송출',
  'screen-share': '화면 공유', monitor: '모니터 화면', film: '영화 영상', clapperboard: '장면 촬영', image: '이미지 사진 그림',
  'message-square': '채팅 메시지', 'message-circle': '메시지 대화', users: '사람들 시청자 팀', user: '사람 사용자', hand: '손 손들기',
  heart: '하트 좋아요 사랑', 'thumbs-up': '좋아요 추천', 'thumbs-down': '싫어요', smile: '웃음 스마일', laugh: '웃음', 'party-popper': '축하 파티',
  gift: '선물 후원', star: '별 즐겨찾기', trophy: '트로피 우승', crown: '왕관', flame: '불 핫', zap: '번개 빠른', coffee: '커피 휴식 자리비움',
  lock: '잠금', 'lock-open': '잠금해제', power: '전원 끄기', moon: '달 밤 잠자기 다크모드', sun: '해 밝기 라이트모드', settings: '설정 톱니',
  terminal: '터미널 명령', code: '코드 개발', bug: '버그 디버그', cpu: 'CPU 칩', wifi: '와이파이 인터넷', keyboard: '키보드', mouse: '마우스',
  laptop: '노트북', smartphone: '스마트폰 휴대폰', 'layout-grid': '창 그리드 미션컨트롤', maximize: '최대화 전체화면', minimize: '최소화',
  globe: '웹 인터넷 브라우저 지구', house: '홈 집', map: '지도', 'map-pin': '위치 장소', mail: '메일 이메일', send: '보내기 전송',
  calendar: '달력 일정 캘린더', clock: '시계 시간', timer: '타이머', 'alarm-clock': '알람', notebook: '노트 공책', 'sticky-note': '메모 포스트잇',
  'book-open': '책', bookmark: '북마크', 'shopping-cart': '쇼핑 장바구니', 'credit-card': '카드 결제', wallet: '지갑', 'chart-column': '차트 그래프 통계',
  calculator: '계산기', cloud: '클라우드 구름', database: '데이터베이스 DB', server: '서버', 'git-branch': '깃 브랜치', rocket: '로켓 시작 출시',
  briefcase: '업무 회사 가방', 'gamepad-2': '게임 패드', joystick: '게임 조이스틱', palette: '팔레트 디자인 색', bot: '봇 로봇 AI', brain: '두뇌 AI 생각',
  lightbulb: '전구 아이디어 조명 불', target: '목표 과녁', flag: '깃발', key: '열쇠 키', shield: '방패 보안', eye: '눈 보기', 'eye-off': '숨기기',
  phone: '전화', 'phone-off': '전화 끊기', 'arrow-left': '왼쪽 뒤로', 'arrow-right': '오른쪽 앞으로', 'arrow-up': '위', 'arrow-down': '아래',
  'refresh-cw': '새로고침', plus: '더하기 추가', minus: '빼기', x: '닫기 취소 엑스', check: '체크 완료 확인', info: '정보', 'triangle-alert': '경고 주의',
  sparkles: '반짝 효과 마법', 'wand-sparkles': '마법봉 효과', speaker: '스피커', 'audio-lines': '오디오 소리', podcast: '팟캐스트', radio: '라디오',
};

const icons = {};
const groups = [];
const missing = [];
for (const [id, ko, en, list] of GROUPS) {
  const names = [];
  for (const name of list.split(/\s+/)) {
    if (icons[name]) continue;
    const file = path.join(src, 'icons', `${name}.svg`);
    if (!fs.existsSync(file)) {
      missing.push(name);
      continue;
    }
    const svg = fs.readFileSync(file, 'utf8');
    const inner = svg.match(/<svg[^>]*>([\s\S]*?)<\/svg>/)?.[1];
    if (!inner) continue;
    icons[name] = inner.replace(/\s*\n\s*/g, '').replace(/\s+\/>/g, '/>').trim();
    names.push(name);
  }
  groups.push({ id, ko, en, icons: names });
}

const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
const out = {
  source: `Lucide ${pkg.version} (ISC) – https://lucide.dev – see THIRD_PARTY_NOTICES.md`,
  groups,
  ko: Object.fromEntries(Object.entries(KO).filter(([k]) => icons[k])),
  icons,
};
fs.writeFileSync(path.join(root, 'web', 'glyphs.json'), JSON.stringify(out));

const license = fs.readFileSync(path.join(src, 'LICENSE'), 'utf8');
fs.writeFileSync(
  path.join(root, 'THIRD_PARTY_NOTICES.md'),
  `# Third-party notices\n\nPhoneDeck's built-in key icons (\`web/glyphs.json\`) come from [Lucide](https://lucide.dev) ${pkg.version}.\n\n\`\`\`\n${license.trim()}\n\`\`\`\n`,
);

console.log(`glyphs: ${Object.keys(icons).length} icons in ${groups.length} groups, ${(JSON.stringify(out).length / 1024).toFixed(1)} kB`);
if (missing.length) console.log(`not in this Lucide version: ${missing.join(', ')}`);
