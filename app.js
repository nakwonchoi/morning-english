(() => {
  const START = '2027-01-01';       // 시작일
  const TALK_START = '2027-02-01';  // 회화 전환일
  const NEW_PER_DAY = 5;
  const REVIEW_PER_DAY = 5;
  const TALK_WORDS = 3;             // 회화 기간에 함께 배우는 새 단어 수
  const TALK_DAY_MAX = 12;          // 회화 기간 하루 최대 문제 수
  const WINDOW = 30;                // 레벨 판정에 쓰는 최근 문제 수
  const PASS = 24;                  // 그중 맞혀야 하는 수 (80%)
  const KEY = 'morning-english';
  const LEVEL_NAME = { 1: '기본', 2: '중급', 3: '심화' };

  const parse = (src, kind) => Object.entries(src).flatMap(([level, text]) =>
    text.trim().split('\n').map(line => {
      const [en, ko, a, b] = line.split('|');
      return { kind, level: Number(level), en, ko, ex: a, exKo: b };
    }));
  const DECK = { word: parse(window.WORDS, 'word'), talk: parse(window.TALK, 'talk') };
  const BY_ID = new Map([...DECK.word, ...DECK.talk].map(q => [q.kind + ':' + q.en, q]));
  const id = q => q.kind + ':' + q.en;

  const fresh = () => ({ word: { level: 1, recent: [] }, talk: { level: 1, recent: [] }, items: {}, days: {}, today: null });
  const load = () => { try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return fresh(); } };
  let state = load();
  let practice = false;   // 시작일 전 '미리 해보기'는 저장하지 않음
  const save = () => { if (!practice) localStorage.setItem(KEY, JSON.stringify(state)); };

  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dayKey(new Date());
  const phase = () => today() >= TALK_START ? 'talk' : 'word';
  const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  const app = document.getElementById('app');
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids.filter(k => k != null && k !== false));
    return node;
  };
  const show = (...nodes) => { app.replaceChildren(...nodes.filter(Boolean)); window.scrollTo(0, 0); };
  const button = (text, onclick, cls = '') => el('button', { textContent: text, onclick, className: cls, type: 'button' });
  // ---------- 발음 재생 ----------
  let utterance = null;   // 재생 중에 지워지지 않도록 붙잡아 둠
  if ('speechSynthesis' in window) speechSynthesis.getVoices();   // 음성 목록 미리 불러오기
  const speak = text => {
    if (!('speechSynthesis' in window)) return alert('이 화면에서는 발음 듣기를 지원하지 않습니다.');
    // 지원하는 아이폰에서는 무음 모드여도 소리가 나도록 '재생' 용도로 지정
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* 지원하지 않으면 그대로 */ }
    // 말하는 중이 아닐 때 cancel()을 하면 아이폰에서 다음 재생이 빠질 수 있음
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US'; utterance.rate = 0.85; utterance.volume = 1;
    const voices = speechSynthesis.getVoices().filter(v => v.lang.replace('_', '-') === 'en-US' && v.localService);
    const voice = voices.find(v => v.name.startsWith('Samantha')) || voices.find(v => v.default);
    if (voice) utterance.voice = voice;
    speechSynthesis.resume();
    speechSynthesis.speak(utterance);
  };

  // ---------- 오늘의 문제 구성 ----------
  // 현재 레벨 → 윗 레벨 → 아랫 레벨 순으로 새 문제를 고름
  function pickNew(kind, count) {
    const level = state[kind].level;
    const order = q => q.level >= level ? q.level - level : 10 + level - q.level;
    return DECK[kind].filter(q => !state.items[id(q)]).sort((a, b) => order(a) - order(b)).slice(0, count);
  }

  function buildToday() {
    const kind = phase();
    const date = today();
    if (state.today && state.today.date === date && state.today.kind === kind) return state.today;
    const main = pickNew(kind, NEW_PER_DAY);
    // 회화 기간에는 새 단어도 함께. 회화가 모자라면 그만큼 단어로 채움
    const extra = kind === 'talk' ? pickNew('word', TALK_WORDS + NEW_PER_DAY - main.length) : [];
    const news = [...main, ...extra];
    const max = kind === 'talk' ? TALK_DAY_MAX : NEW_PER_DAY + REVIEW_PER_DAY;
    // 복습: 틀렸거나 덜 익힌 것, 오래 안 본 것 우선
    const reviews = Object.entries(state.items)
      .filter(([key, v]) => BY_ID.has(key) && v.due <= date)
      .sort((a, b) => a[1].box - b[1].box || a[1].due.localeCompare(b[1].due))
      .slice(0, Math.max(max - news.length, 0))
      .map(([key]) => key);
    state.today = { date, kind, queue: [...news.map(id), ...shuffle(reviews)], done: 0, total: news.length + reviews.length, right: 0, missed: [], levelUp: 0 };
    save();
    return state.today;
  }

  // ---------- 채점 ----------
  function grade(q, correct) {
    const t = state.today;
    const key = id(q);
    const first = !t.missed.includes(key);
    if (first) {
      const item = state.items[key] || { box: 0 };
      item.box = correct ? Math.min(item.box + 1, 4) : 0;
      const next = new Date();
      next.setDate(next.getDate() + [1, 1, 3, 7, 14][item.box]);
      item.due = dayKey(next);
      state.items[key] = item;

      const track = state[q.kind];
      track.recent = [...track.recent, correct ? 1 : 0].slice(-WINDOW);
      if (track.level < 3 && track.recent.length === WINDOW && track.recent.reduce((s, v) => s + v, 0) >= PASS) {
        track.level += 1;
        track.recent = [];
        t.levelUp = track.level;
      }
    }
    t.queue.shift();
    if (correct) {
      t.done += 1;
      if (first) t.right += 1;
    } else {
      if (first) t.missed.push(key);
      t.queue.push(key);   // 맞힐 때까지 다시 출제
    }
    if (!t.queue.length) state.days[t.date] = { right: t.right, total: t.total };
    save();
  }

  // ---------- 문제 화면 ----------
  const clean = s => s.toLowerCase().replace(/[.,!?]/g, '').trim();
  const blank = q => {
    const re = new RegExp('\\b' + q.en + '\\b', 'i');
    return q.ex && re.test(q.ex) ? q.ex.replace(re, '_____') : null;
  };
  const choices = (q, field) => {
    const pool = DECK[q.kind].filter(o => o.level === q.level && o.en !== q.en && o[field] !== q[field]);
    return shuffle([q[field], ...shuffle(pool).slice(0, 3).map(o => o[field])]);
  };

  function ask() {
    const t = state.today;
    if (!t.queue.length) return result();
    const q = BY_ID.get(t.queue[0]);
    if (!q) { t.queue.shift(); return ask(); }
    const level = state[q.kind].level;
    const head = [
      el('p', { className: 'sub', textContent: `${q.kind === 'word' ? '단어' : '회화'} · 레벨 ${level} ${LEVEL_NAME[level]} · ${t.done + 1} / ${t.total}` }),
      el('div', { className: 'bar' }, el('i', { style: `width:${(t.done / t.total) * 100}%` }))
    ];
    const quit = button('처음 화면으로', home, 'link');

    // 처음 보는 문제는 먼저 익히기
    if (!state.items[id(q)] && !t.studied?.includes(id(q))) {
      show(...head,
        el('div', { className: 'card center' },
          el('p', { className: 'sub', textContent: '새로 배우기' }),
          el('div', { className: 'big', textContent: q.en }),
          el('p', { textContent: q.ko }),
          q.kind === 'word' ? el('p', { className: 'sub', textContent: `${q.ex}\n${q.exKo}`, style: 'white-space:pre-line' })
            : el('p', { className: 'sub', textContent: '상황: ' + q.ex }),
          button('발음 듣기', () => speak(q.kind === 'word' ? `${q.en}. ${q.ex}` : q.en))),
        button('문제 풀기', () => { (t.studied ||= []).push(id(q)); save(); ask(); }, 'main'),
        quit);
      return;
    }

    const card = el('div', { className: 'card center' });
    const area = el('div');
    const after = el('div');

    const finish = correct => {
      grade(q, correct);
      after.replaceChildren(
        el('div', { className: 'card center' },
          el('p', { textContent: correct ? '정답입니다' : '다시 한 번! 잠시 뒤에 또 나옵니다' }),
          el('div', { className: 'big', textContent: q.en }),
          el('p', { textContent: q.ko }),
          q.kind === 'word' ? el('p', { className: 'sub', textContent: q.ex }) : null,
          button('발음 듣기', () => speak(q.en))),
        button('다음', ask, 'main'));
      after.scrollIntoView({ behavior: 'smooth', block: 'end' });
    };

    const multiple = field => {
      const buttons = choices(q, field).map(value => button(value, () => {
        buttons.forEach(b => { b.disabled = true; if (b.textContent === q[field]) b.className = 'ok'; });
        const correct = value === q[field];
        if (!correct) buttons.find(b => b.textContent === value).className = 'no';
        finish(correct);
      }));
      area.append(...buttons);
    };

    // 레벨에 따라 문제 형태가 달라짐
    if (level === 1) {
      card.append(el('p', { className: 'sub', textContent: '무슨 뜻일까요?' }), el('div', { className: 'big', textContent: q.en }), button('발음 듣기', () => speak(q.en)));
      multiple('ko');
    } else if (level === 2) {
      card.append(el('p', { className: 'sub', textContent: '영어로 고르세요' }), el('div', { className: 'big', textContent: q.ko }));
      if (q.kind === 'talk') card.append(el('p', { className: 'sub', textContent: '상황: ' + q.ex }));
      multiple('en');
    } else if (q.kind === 'word') {
      const sentence = blank(q);
      const input = el('input', { autocapitalize: 'off', autocomplete: 'off', spellcheck: false, placeholder: q.en[0] + ' …' });
      input.setAttribute('autocorrect', 'off');
      const submit = () => {
        if (input.disabled || !input.value.trim()) return;
        input.disabled = true; ok.disabled = true; skip.disabled = true;
        finish(clean(input.value) === clean(q.en));
      };
      input.onkeydown = e => { if (e.key === 'Enter') submit(); };
      const ok = button('확인', submit);
      const skip = button('모르겠어요', () => { input.disabled = true; ok.disabled = true; skip.disabled = true; finish(false); }, 'link');
      card.append(el('p', { className: 'sub', textContent: '철자를 직접 써 보세요' }), el('div', { className: 'big', textContent: q.ko }));
      if (sentence) card.append(el('p', { textContent: sentence }));
      area.append(input, ok, skip);
    } else {
      const words = q.en.split(' ');
      const picked = [];
      const answer = el('p', { className: 'answer' });
      let done = false;
      const tiles = shuffle(words.map((w, i) => i)).map(i => {
        const tile = button(words[i], () => {
          if (done || picked.includes(tile)) return;
          picked.push(tile); tile.classList.add('used');
          answer.textContent = picked.map(p => p.textContent).join(' ');
          if (picked.length === words.length) { done = true; finish(clean(answer.textContent) === clean(q.en)); }
        }, 'tile');
        return tile;
      });
      const reset = button('다시 놓기', () => {
        if (done) return;
        picked.length = 0; answer.textContent = ''; tiles.forEach(x => x.classList.remove('used'));
      }, 'link');
      card.append(el('p', { className: 'sub', textContent: '단어를 순서대로 눌러 문장을 만드세요' }), el('p', { textContent: q.ko }), answer);
      area.append(el('div', { className: 'center' }, ...tiles), reset);
    }

    show(...head, card, area, after, quit);
  }

  function result() {
    const t = state.today;
    show(
      el('h1', { textContent: '오늘 공부 끝!' }),
      el('div', { className: 'card center' },
        el('div', { className: 'big', textContent: `${t.right} / ${t.total}` }),
        el('p', { className: 'sub', textContent: '한 번에 맞힌 문제' }),
        t.levelUp ? el('p', { textContent: `레벨이 올랐습니다 → ${t.levelUp} ${LEVEL_NAME[t.levelUp]}` }) : null),
      button('처음 화면으로', home, 'main'));
  }

  // ---------- 첫 화면 ----------
  function streak() {
    const d = new Date();
    if (!state.days[dayKey(d)]) d.setDate(d.getDate() - 1);
    let n = 0;
    while (state.days[dayKey(d)]) { n += 1; d.setDate(d.getDate() - 1); }
    return n;
  }

  function levelCard(kind) {
    const track = state[kind];
    const right = track.recent.reduce((s, v) => s + v, 0);
    const name = kind === 'word' ? '단어' : '회화';
    const learned = Object.keys(state.items).filter(k => k.startsWith(kind + ':')).length;
    return el('div', { className: 'card' },
      el('p', { textContent: `${name} 레벨 ${track.level} · ${LEVEL_NAME[track.level]}` }),
      track.level < 3
        ? el('div', { className: 'bar' }, el('i', { style: `width:${Math.min(right / PASS, 1) * 100}%` }))
        : null,
      el('p', { className: 'sub', textContent: track.level < 3 ? `최근 ${WINDOW}문제 중 ${PASS}개를 한 번에 맞히면 레벨 업 (현재 ${right}개 / ${track.recent.length}문제)` : '최고 레벨입니다.' }),
      el('p', { className: 'sub', textContent: `배운 ${kind === 'word' ? '단어' : '표현'} ${learned} / ${DECK[kind].length}개` }));
  }

  function home() {
    if (today() < START && !practice) {
      const days = Math.round((new Date(START + 'T00:00') - new Date(today() + 'T00:00')) / 86400000);
      return show(
        el('h1', { textContent: '아침영어' }),
        el('div', { className: 'card center' },
          el('div', { className: 'big', textContent: `D-${days}` }),
          el('p', { textContent: '1월 1일부터 시작합니다.' })),
        button('미리 해보기 (기록 안 남음)', () => { practice = true; state = fresh(); home(); }, 'main'));
    }
    const kind = phase();
    const t = buildToday();
    const finished = !t.queue.length;
    show(
      el('h1', { textContent: '아침영어' }),
      el('p', { className: 'sub', textContent: `${practice ? '미리 해보기 · 기록이 남지 않습니다' : (kind === 'word' ? '1월 · 단어 익히기' : '생활 회화 + 단어')} · 연속 ${streak()}일` }),
      levelCard(kind),
      kind === 'talk' ? levelCard('word') : null,
      t.total === 0 ? el('p', { className: 'center', textContent: '오늘은 복습할 문제가 없습니다.' })
        : finished ? el('p', { className: 'center', textContent: `오늘 공부를 마쳤습니다 (${t.right} / ${t.total}). 내일 또 만나요!` })
          : button(t.done ? '이어서 하기' : `오늘의 ${t.total}문제 시작`, ask, 'main'),
      practice ? button('미리 해보기 끝내기', () => { practice = false; state = load(); home(); }, 'link')
        : button('기록 백업 · 복원', backup, 'link'));
  }

  function backup() {
    const box = el('textarea', { value: JSON.stringify(state) });
    const note = el('p', { className: 'sub', textContent: '아래 글을 복사해 메모 앱에 보관하세요. 복원하려면 보관한 글을 붙여 넣고 복원을 누르세요.' });
    show(
      el('h1', { textContent: '기록 백업 · 복원' }), note, box,
      button('복사', () => { box.select(); navigator.clipboard?.writeText(box.value).then(() => { note.textContent = '복사했습니다.'; }); }),
      button('복원', () => {
        try {
          const data = JSON.parse(box.value);
          if (!data.items || !data.word || !data.talk) throw new Error('format');
          state = { ...fresh(), ...data }; save(); home();
        } catch { note.textContent = '백업한 글이 아니어서 복원하지 못했습니다.'; }
      }),
      button('처음 화면으로', home, 'main'));
  }

  // 앱을 켜 둔 채 날짜가 바뀌면 첫 화면을 새로 그림
  let shownDay = today();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && today() !== shownDay) { shownDay = today(); home(); }
  });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
  home();
})();
