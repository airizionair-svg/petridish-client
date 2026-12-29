// ==UserScript==
// @name         PetriDish Client (bact.io)
// @namespace    petridish-client
// @version      2.10.0
// @description  Клиент для клана: лёгкая графика, чистый экран, без ЛК, компаньоны (рес-влив) на клавишах 1–4, кнопка «Все ко мне» для лидера.
// @match        https://bact.io/*
// @match        https://io.petridish.pw/*
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/airizionair-svg/petridish-client/main/client.user.js
// @downloadURL  https://raw.githubusercontent.com/airizionair-svg/petridish-client/main/client.user.js
// @grant        none
// ==/UserScript==

/*
 * Как работает:
 *  - использует встроенный в bact.io механизм сессий (PETRIDISH.createSession / selectSession) —
 *    тот же, что у официального мультибокса на 2 окна; протокол не трогаем;
 *  - помощники — сессии с id 11..14, без отрисовки (рисуется только активное окно);
 *  - у каждого помощника свой ник, свой ЛК (логин/пароль → токен /api/v/tynda) и свой ник-цель;
 *  - окон всего не больше 5 (как в EXE). Сервер не пустил — помощник «отклонён», не долбим.
 *  - логины/пароли ЛК хранятся только в localStorage этого браузера.
 */
(function () {
  'use strict';

  // ---------------- настройки ----------------
  const VERSION = '2.10.0';
  const CLIENT = true;
  const KEY = CLIENT ? 'pdclient.settings.v1' : 'pdmb.settings.v4';
  const MAX_WINDOWS = 5; // как в EXE: основное + 4
  const SLOTS = 4;
  const HELPER_BASE_ID = 10; // id сессий помощников: 11..14
  const START_GAP_MS = 2000; // окна подключаются по очереди, а не залпом
  const MAX_ATTEMPTS = 3; // попыток входа, потом «отклонён»
  const ATTEMPT_TIMEOUT_MS = 12000;
  const RETRY_DELAY_MS = 5000;
  const TOKEN_TTL_MS = 10 * 60 * 1000; // токен ЛК обновляем не реже, чем раз в 10 минут

  // role: 'feed' — колет вирусом и отдаёт всю массу делением; 'guard' — охраняет, собирает еду, иногда подкармливает (W);
  //       'farm' — сам ест еду (и колючки) до 2–3к, относит массу ближайшему соклану (тег клана), себе оставляет 100
  const COLORS = ['#3ddc84', '#4aa3ff', '#ffb02e', '#ff5ab4']; // П1..П4 — цвета точек и линий на карте
  // nick пустой → помощник берёт ник из строки ника в игре (как у тебя)
  const emptySlot = () => ({ on: true, role: 'feed', nick: '', hasPass: false, nickPass: '', target: '', login: '', pass: '', paused: false });
  const DEFAULTS = {
    enabled: false,
    helpers: 4,
    defaultTarget: '', // пусто → ник основного игрока
    feedAll: false, // отдавать массу ВСЕМ: ближайшему игроку, у кого в сумме больше feedAllMin
    feedAllMin: 6000,
    clanFeed: [], // приниматоры клана (выбирает любой в клане): компаньоны кормят и колют их, делятся между ними (пусто — каждый своего)
    farmTo: 6000, // «Фарм»: собирают еду до этой массы…
    farmGive: 'all', // …и отдают: 'all' — ближайшему игроку на карте, 'recv' — приниматорам (нет приниматоров — тебе)
    farmKeep: 700, // себе оставляют (отдают пробелами, W не используют)
    farmSplitN: 5,
    farmSplitEvery: 10000, // фарм: серия пробелов раз в ~10–14 с (чем больше частей, тем шире собирают еду) // фарм: серия пробелов раз в 25–30 с (слияние ~30 с), 0 — выкл
    expTarget: 5400, // режим EXP: растим кормушку («пиццу») до этой массы, потом стоим сверху и W в неё
    expKeep: 60, // EXP: себе оставляем, когда пробелим в кормушку
    expWMs: 70, // EXP: авто-W раз в столько мс
    pieceMax: 16, // сколько частей разрешает сервер: 16 или 64 (режим 64х — серия из 6 пробелов)
    feedList: [], // «мне и этим никам»: ближайшему из тебя и этого списка (пусто — только тебе)
    autoRespawn: true,
    respawnMinMs: 2000, // авторестарт через 2–6 с, как в EXE
    respawnMaxMs: 6000,
    burstSplits: 6, // кормилец: примерно столько пробелов в серии (каждый раз чуть по-разному)
    // Охота с вирусом
    virusSearchRadius: 4500, // ищем вирус не дальше этого от части; далёкий — подгоняем выстрелами
    virusSearchRadiusCapped: 7000, // если ВСЕ твои части в лимите — любой видимый вирус
    maxHops: 10, // сколько раз можно «перекинуть» вирус ближе к части (в т.ч. повторно тем же вирусом)
    maxHuntersPerPart: 1,
    maxHunters: 1, // колет всегда ровно один помощник, остальные вливают
    ejectsPerHop: 20, // W на один вирус (нужно 7, запас на промахи), потом бросаем этот вирус
    explodeMinOwnMass: 700, // меньше этой массы помощник колоть не берётся
    // Характер кормильца: веса тактик на каждую жизнь
    // Основная схема: заспавнился → сразу пробелы к тебе → плывёт → отдаёт. Остальное — для разнообразия.
    tactics: { rush: 100, approach: 0, zigzag: 0, intercept: 0, escort: 0, farm: 0, shadow: 0 },
    spreadParts: true, // раскидывать массу по всем твоим частям, а не в одну
    human: true, // «один пробел на всех»: клавиши жмёт один помощник за раз, остальные ждут, пока освободится
    moveStyles: { straight: 100, wobble: 0, arc: 0, spiral: 0, slide: 0 }, // как плывёт к тебе (прямо, как курсор на тебе)
    guardGiveW: false, // охранник отдаёт лишнее W (выкл — не плюётся в тебя)
    spreadSwitchMs: [300, 650], // как часто помощник переводит прицел на другую твою часть
    turnGapMs: 700, // очередь вливания: следующий начинает через ~0,7 с после того, как предыдущий закончил серию
    cappedWaitMs: 1500, // все твои части в потолке — ждём не дольше, потом всё равно отдаём
    // Точный укол
    alignDeg: 10, // помощник, вирус и часть должны стоять на одной линии (± градусов)
    virusFeeds: 7, // на bact.io вирус 100 → +~12 за W → лопается на 7-м (проверено на сервере)
    stillSpeed: 160, // стрелять, только когда почти остановился (ед./с)
    // Командир: комбинации на всю команду. Без задачи помощник ведёт себя как раньше.
    cmd: { on: true, relay: false, doublePop: false, cover: true, noWaste: true, relayFar: 3500, leadSec: 0.25 },
    recordMode: false, // все в одну трубу: только кормят, сразу пробелы
    // --- Селфид (отдельный режим, обычную игру не трогает) ---
    cmode: 'feed', // feed — рес и влив; stand — стоят; spread — стоят вокруг тебя равномерно; selffeed
    sfOn: false, // помощники: авто-W + пробелы в тебя без остановки
    sfKeep: 2000, // столько массы компаньон оставляет себе на селфиде (с неё снова растёт за секунды)
    sfBuild: 50000, // слили/заспавнился — сначала W до этой массы, потом пробелы
    sfGap: 400, // держится на таком расстоянии от края твоей части
    sfEjectMs: 60, // W помощников раз в столько мс
    sfSplitMs: 140, // пробел помощников не чаще
    sfOwnerW: true, // авто-W тебе (главное окно)
    sfOwnerWMs: 60,
    // Резкость пробелов: у каждого помощника на каждую жизнь свой темперамент
    splitStyle: 'mixed', // mixed — вперемешку; sharp — все резкие; calm — все спокойные
    temperWeights: { sharp: 35, normal: 40, calm: 25 },
    tab: 'main', // открытая вкладка панели
    explodeCooldownMs: 800, // пауза между уколами
    // Отдача массы: подойти и делиться (пробел) в игрока.
    splitDistance: 450,
    splitIntervalMs: 110,
    // Взрыв своей части вирусом.
    explode: true,
    explodeMinMass: 22500,
    explodeMaxMass: 32500,
    parked: false, // «Остановить»: компаньоны отдали всю массу и сидят в наблюдении (не отключаются)
    huntLevel: 1, // сколько компаньонов колют одновременно: 1–4 (каждый своим вирусом)
    speed: 'slow', // темп компаньонов: slow (как было) / mid / fast / ultra / turbo
    reburstMinMass: 2500, // склеился в шар больше этого — снова пробелы
    avoid: true, // обходить крупных чужих стороной
    explode2: false, // второй диапазон масс для укола (например 30000–32500 вдобавок к 20000–22500)
    explode2Min: 30000,
    explode2Max: 32500,
    virusMaxDistance: 1300,
    virusGap: 140,
    standTolerance: 90,
    ejectIntervalMs: 70,
    // Охрана / подкормка / живое движение.
    guardRadius: 1600, // кого считаем угрозой: чужие клетки в этом радиусе от края хозяина
    threatRatio: 1.25, // угроза — если масса чужой клетки больше части хозяина в 1,25 раза
    forageRadius: 1400, // еду собираем не дальше этого от хозяина
    giveSurplus: 600, // набрал столько сверх стартовой массы — несёт хозяину
    orbitGap: 260, // на каком расстоянии от края хозяина кружит охранник
    alive: true, // «живое» движение (покачивание, кружение)
    orderMs: 6000, // сколько длится ручной приказ
    // Клан и враги.
    clanTag: '王', // свои — ТОЛЬКО те, у кого этот знак в нике; все остальные — враги
    flee: false, // убегать от врагов (раньше было вкл — компаньоны дёргались при толпе игроков); теперь обходят
    fleeRadius: 650, // на каком расстоянии (от края до края) враг считается опасным
    // Фермер.
    farmMinMass: 1200, // набрал случайно от…
    farmMaxMass: 2000, // …до — несёт соклану
    keepMass: 100, // сколько оставить себе
    eatViruses: true, // фермер ест колючки, если может (больше колючки в 1,33 раза)
    switchKey: 'Backquote', // ` (Ё) — по всем окнам; Tab остаётся у официального мультибокса
    mapKey: 'KeyM', // режим карты: выбор помощника и точки маршрута кликом
    splitKey: 'KeyE', // выбранные помощники делятся в курсор
    ejectKey: 'KeyQ', // выбранные помощники стреляют массой (W) в курсор
    keysAlways: true, // E/Q работают и вне режима карты (выкл — только в режиме карты, игре клавиши не мешают)
    rememberPasswords: true, // выкл — пароли живут только до закрытия вкладки и не пишутся в localStorage
    autoRetryMs: 60000, // отклонённый помощник пробует снова через минуту (0 — никогда)
    humanInput: true, // «живые руки»: мышь и клавиши как у человека с вкладками (2.10)
    pourAlways: true, // не ждать: нет свободной части — лить в любую (колющие при этом колют)
    capFeedOthers: false, // ты весь в лимите — кормить других игроков (обычно выкл.: всё только тебе/приниматору)
    joinGapMs: [3000, 7000], // заходят за тобой по одному: пауза между входами 3–7 с
    mapMode: false,
    panelOpen: true,
    panelPos: null,
    slots: Array.from({ length: SLOTS }, emptySlot),
  };
  const SECRET = ['pass', 'nickPass'];
  const CFG_REV = 11; // 1.3: активнее отдают — у кого стоят старые значения по умолчанию, заменяем новыми
  const loadCfg = () => {
    try {
      const c = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
      c.slots = Array.from({ length: SLOTS }, (_, i) => {
        const sl = { ...emptySlot(), ...(c.slots && c.slots[i]) };
        if (c.slots && c.slots[i] && c.slots[i].hasPass === undefined) sl.hasPass = !!sl.nickPass; // со старых версий
        return sl;
      });
      c.tactics = { ...DEFAULTS.tactics, ...(c.tactics || {}) };
      if (!Array.isArray(c.clanFeed)) c.clanFeed = c.clanFeed ? [String(c.clanFeed)] : []; // 1.9: был один ник
      c.cmd = { ...DEFAULTS.cmd, ...(c.cmd || {}) };
      c.temperWeights = { ...DEFAULTS.temperWeights, ...(c.temperWeights || {}) };
      c.moveStyles = { ...DEFAULTS.moveStyles, ...(c.moveStyles || {}) };
      if (!(c.cfgRev >= CFG_REV)) {
        // меняем только то, что человек не трогал (стояло старое значение по умолчанию)
        const t = c.tactics || {};
        const oldDefault = (t.rush === 25 && t.approach === 25 && t.farm === 12) || (t.rush === 30 && t.approach === 35 && t.farm === 15) || (t.rush === 30 && t.approach === 30 && t.farm === 4) || (t.rush === 55 && t.approach === 15);
        if (oldDefault) c.tactics = { ...DEFAULTS.tactics };
        if (c.giveSurplus === 1200) c.giveSurplus = DEFAULTS.giveSurplus;
        if (c.farmMinMass === 2000 && c.farmMaxMass === 3000) { c.farmMinMass = DEFAULTS.farmMinMass; c.farmMaxMass = DEFAULTS.farmMaxMass; }
        if (!(c.cfgRev >= 10)) { if (c.farmKeep === 400) c.farmKeep = 700; } // 2.1: отдают пробелами, себе 700
        if (!(c.cfgRev >= 9)) { // 1.6.8: не боятся игроков (обходят), колют вирусом рядом с частью
          c.flee = false; c.avoid = true; c.virusSearchRadius = 4500; c.virusSearchRadiusCapped = 7000; c.human = true;
        }
        if (!(c.cfgRev >= 8)) { // 1.5.1: спавн → пробелы → прямо к тебе → влив (без узоров)
          c.tactics = { ...DEFAULTS.tactics }; c.moveStyles = { ...DEFAULTS.moveStyles };
          c.virusSearchRadius = DEFAULTS.virusSearchRadius; c.virusSearchRadiusCapped = DEFAULTS.virusSearchRadiusCapped;
        }
        if (!(c.cfgRev >= 7)) { c.cmd = { ...c.cmd, doublePop: false }; c.maxHunters = 1; c.maxHuntersPerPart = 1; } // 1.5: колет один
        if (!(c.cfgRev >= 6)) { // 1.4.2: охотнее колют
          if (c.virusSearchRadius === 6000 || c.virusSearchRadius === 5000) c.virusSearchRadius = DEFAULTS.virusSearchRadius;
          if (c.virusSearchRadiusCapped === 9000) c.virusSearchRadiusCapped = DEFAULTS.virusSearchRadiusCapped;
          if (c.maxHops === 6 || c.maxHops === 4) c.maxHops = DEFAULTS.maxHops;
          if (c.explodeCooldownMs === 3000) c.explodeCooldownMs = DEFAULTS.explodeCooldownMs;
        }
        if (!(c.cfgRev >= 5)) { // 1.4: проще и «человечнее» — сразу пробелы, прямо к тебе, без эстафеты
          if (!t.farm || t.rush === 55 || t.rush === 30 || t.rush === 25) c.tactics = { ...DEFAULTS.tactics };
          c.moveStyles = { ...DEFAULTS.moveStyles };
          c.cmd = { ...c.cmd, relay: false };
          c.human = true;
        }
        if (!(c.cfgRev >= 11)) { // 2.9: селфид отдаёт почти всё (растёт заново за секунды), спавн быстрее
          if (c.sfKeep === 10000) c.sfKeep = DEFAULTS.sfKeep;
        }
        c.cfgRev = CFG_REV;
      }
      return c;
    } catch {
      return { ...DEFAULTS, slots: Array.from({ length: SLOTS }, emptySlot) };
    }
  };
  let cfg = loadCfg();
  const saveCfg = () => {
    try {
      const out = cfg.rememberPasswords ? cfg
        : { ...cfg, slots: cfg.slots.map((s) => { const o = { ...s }; SECRET.forEach((k) => { o[k] = ''; }); return o; }) };
      localStorage.setItem(KEY, JSON.stringify(out));
    } catch {}
  };
  if (!cfg.rememberPasswords) saveCfg(); // на всякий случай: в хранилище не должно остаться паролей
  // ================= КЛИЕНТ: ранняя часть (до загрузки игры) =================
  // Лёгкая графика, без ЛК, чистый экран. Работает до того, как игра прочитает свои настройки.
  const CL_DEF = { lite: true, skins: true, clean: true, gameMenu: false, clanCode: '', clanKey: '', clanAllow: true, clanOpen: true, teamOpen: true, zoom: 0.9, cursorView: false, scouts: 2, rev: 0, hl: true, hud: true, allowCtl: true, leaderKey: '', adminKey: '', ccfg: null, ukey: '', uat: 0 };
  for (const [k, v] of Object.entries(CL_DEF)) if (cfg['cl_' + k] === undefined) cfg['cl_' + k] = v;
  if (!(cfg.cl_rev >= 2)) { cfg.cl_zoom = 0.9; cfg.cl_rev = 2; } // 1.6.4: камера в игре ближе (×2 было слишком далеко)
  // в клиенте всё лишнее выключено: только рес-влив, без ЛК, без командира/карты/рекорда
  cfg.cmd = { ...cfg.cmd, on: false };
  cfg.mapMode = false; cfg.recordMode = false;
  cfg.slots.forEach((sl) => { sl.login = ''; sl.pass = ''; sl.role = 'feed'; sl.target = ''; }); // кому отдавать — только через приниматора клана
  cfg.feedList = []; cfg.defaultTarget = '';
  if (!['feed', 'stand', 'spread', 'scout', 'selffeed', 'farm', 'exp'].includes(cfg.cmode)) cfg.cmode = 'feed';
  cfg.sfOn = cfg.cmode === 'selffeed';
  saveCfg();

  // --- без личного кабинета: игра всегда подключается без токена ЛК ---
  try {
    Object.defineProperty(window, '__tyndaToken', { configurable: false, get: () => '', set: () => {} });
  } catch (e) { console.warn('[client] не смог отключить ЛК', e); }

  // --- лёгкая графика: правим настройки игры до её запуска ---
  const LITE = {
    animation: false, rotation: false, shadow: false, multiSkins: false, stickers: false, pixels: false,
    newGrid: false, oldGrid: false, gameBackground: true, gameBackgroundColor: '0x000000', mainBackground: false,
    sectors: true, sectorsColor: '0x2a2a2a', border: true, borderColor: '0x333333', transparent: false,
    replayRecordingEnabled: false, uiGlassBlur: 0, uiAccentGlow: 0, uiAmbientEffects: false, uiGradientSurfaces: false,
    chatTranslate: false, appTheme: 'dark',
    wideView: true, // зум: можно отдалить камеру колесом почти до всей карты (без этого игра держит близко)
  };
  const liteSettings = () => ({ ...LITE, skins: !!cfg.cl_skins });
  // Чат от компаньонов: в чате игры «/p1 текст» … «/p4 текст» — пишет компаньон 1…4.
  // Только сообщения: команды («/…») через компаньонов не отправляются. Ловим Enter раньше игры.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const el = e.target;
    if (!el || !(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') || (el.closest && el.closest('#pdc,#pdmb,#pdmb-setup'))) return;
    const m = /^\s*\/p([1-4])(?:\s+([\s\S]*))?$/i.exec(el.value || '');
    if (!m) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const ok = window.__pdcChat ? window.__pdcChat(Number(m[1]), (m[2] || '').trim()) : false;
    if (ok) {
      // очистить поле так, чтобы React-игра тоже увидела пустую строку
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
      set.call(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, true);
  // Tab в клиенте — обзор карты. Ловим раньше игры (она тоже вешает Tab на свой мультибокс).
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(type, (e) => {
      if (window.__pdcKey && window.__pdcKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
  }
  if (cfg.cl_lite) {
    try {
      const ps = JSON.parse(localStorage.getItem('playerSettings') || '{}');
      Object.assign(ps, liteSettings());
      // переключение окон игры с Tab убираем (Tab — наш обзор карты)
      if (ps.hotkeys && ps.hotkeys.actionBindings && ps.hotkeys.actionBindings.multiboxSwitch === 'Tab') ps.hotkeys.actionBindings.multiboxSwitch = 'F8';
      localStorage.setItem('playerSettings', JSON.stringify(ps));
      localStorage.setItem('theme', 'dark');
    } catch {}
  }

  // --- чистый экран: оставляем только лидерборд и чат ---
  const CLEAN_CSS = `
html.pdc-clean section[class*="origin-bottom-right"],
html.pdc-clean .main-ui-container > div[class*="left-1/2"][class*="top-0"],
html.pdc-clean .main-ui-container > div[class*="left-1/2"][class*="bottom-0"],
html.pdc-clean:not(.pdc-gamemenu) section[class*="origin-top-left"] { display: none !important; }
html.pdc-lite *, html.pdc-lite *::before, html.pdc-lite *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
html.pdc-nolk .pdc-hide { display: none !important; }
html.pdc-zen section[class*="origin-"],
html.pdc-zen .main-ui-container > div[class*="left-1/2"][class*="top-0"],
html.pdc-zen .main-ui-container > div[class*="left-1/2"][class*="bottom-0"] { display: none !important; }
html.pdc-zen #pdc > :not(#pdc-lock), html.pdc-zen #pdc-hud, html.pdc-zen #pdc-srv, html.pdc-zen #pdc-hl { display: none !important; }`;
  const applyHtmlFlags = () => {
    const de = document.documentElement;
    if (!de) return;
    de.classList.toggle('pdc-clean', !!cfg.cl_clean);
    de.classList.toggle('pdc-gamemenu', !!cfg.cl_gameMenu);
    de.classList.toggle('pdc-lite', !!cfg.cl_lite);
    de.classList.add('pdc-nolk');
    if (!document.getElementById('pdc-early-css')) {
      const st = document.createElement('style');
      st.id = 'pdc-early-css';
      st.textContent = CLEAN_CSS;
      (document.head || de).appendChild(st);
    }
  };
  applyHtmlFlags();
  document.addEventListener('DOMContentLoaded', applyHtmlFlags);


  /** Ждём объект игры; если за timeoutMs не появился — сообщаем (игра обновилась или скрипт не на той странице). */
  const waitFor = (fn, ms = 200, timeoutMs = 60000) =>
    new Promise((res, rej) => {
      const t0 = Date.now();
      const t = setInterval(() => {
        let v = null;
        try { v = fn(); } catch {}
        if (v) { clearInterval(t); res(v); }
        else if (Date.now() - t0 > timeoutMs) { clearInterval(t); rej(new Error('timeout')); }
      }, ms);
    });

  waitFor(() => window.PETRIDISH && window.PETRIDISH.primary && window.PETRIDISH.createSession && window.PETRIDISH)
    .then(init)
    .catch(() => {
      console.warn('[pdmb] за минуту не нашёл window.PETRIDISH — вероятно, игра обновилась и скрипт нужно поправить');
      const warn = document.createElement('div');
      warn.textContent = 'Мультибокс+ ' + VERSION + ': не нашёл движок игры. Обнови страницу; если не помогло — игра обновилась, скрипт нужно поправить.';
      Object.assign(warn.style, { position: 'fixed', right: '8px', bottom: '60px', zIndex: 100000, background: '#7a1d1d', color: '#fff', padding: '8px 12px', borderRadius: '8px', font: 'bold 12px system-ui,sans-serif', maxWidth: '280px', cursor: 'pointer' });
      warn.title = 'клик — скрыть';
      warn.onclick = () => warn.remove();
      document.body.appendChild(warn);
    });

  function init(PD) {
    // Защита от двух копий скрипта (старая + новая в Tampermonkey): они мешают друг другу.
    if (document.getElementById('pdmb') || window.__PDMB_RUNNING) {
      const warn = document.createElement('div');
      warn.textContent = 'Мультибокс+: в Tampermonkey включено НЕСКОЛЬКО копий скрипта. Оставь одну (' + VERSION + '), остальные удали и обнови страницу.';
      Object.assign(warn.style, { position: 'fixed', left: '50%', top: '60px', transform: 'translateX(-50%)', zIndex: 100000, background: '#7a1d1d', color: '#fff', padding: '10px 14px', borderRadius: '8px', font: 'bold 14px system-ui,sans-serif' });
      document.body.appendChild(warn);
      console.warn('[pdmb] вторая копия скрипта — не запускаюсь');
      return;
    }
    window.__PDMB_RUNNING = VERSION;
    const helpers = new Map(); // id -> состояние помощника

    // ---------- рендер только активного окна ----------
    function patchRender(session) {
      const app = session.app;
      if (!app || app.__pdmbPatched) return;
      const orig = app.syncRenderTickerState.bind(app);
      app.syncRenderTickerState = function (...args) {
        if (session.active === false) return app.stopRenderTicker(true);
        return orig(...args);
      };
      app.__pdmbPatched = true;
      if (session.active === false) app.stopRenderTicker(true);
    }
    const patchAll = () => PD.sessions.forEach(patchRender);
    patchAll();
    setInterval(patchAll, 2000);

    // ---------- утилиты ----------
    const norm = (s) => String(s || '').trim().toLowerCase();
    const mainConn = () => PD.primary.stores.connect.getState();
    const mainNick = () => mainConn().nickname || PD.primary.app.userNickName || '';
    const slotOf = (h) => cfg.slots[h.index - 1] || emptySlot();
    /** Масса части подходит для укола вирусом (основной диапазон или второй, если включён). */
    // игра считает массу по радиусу — полная часть бывает 32 507 при лимите 32 500, поэтому верх диапазона с запасом
    const popTop = (m) => m + Math.max(200, m * 0.01);
    const inPopRange = (m) => (m >= cfg.explodeMinMass && m <= popTop(cfg.explodeMaxMass)) || (!!cfg.explode2 && m >= cfg.explode2Min && m <= popTop(cfg.explode2Max));
    const SELF = new Set(['', 'мне', 'я', 'me', 'self', 'мой', 'моё']);
    const pickNick = (...vals) => { for (const v of vals) if (!SELF.has(norm(v))) return norm(v); return norm(mainNick()); };
    // приниматоры клана (несколько): каждый компаньон берёт одного — ближайшего и наименее занятого
    const recvList = () => (Array.isArray(cfg.clanFeed) ? cfg.clanFeed : cfg.clanFeed ? [cfg.clanFeed] : []).map(norm).filter(Boolean);
    const ownerNickOf = (h) => { const l = recvList(); if (l.length) return l.includes(h.recvNick) ? h.recvNick : l[(h.index - 1) % l.length]; return pickNick(slotOf(h).target, cfg.defaultTarget); };
    const targetNickOf = (h) => (h.capAlt ? h.capAlt : cfg.feedAll && h.allTarget ? h.allTarget : ownerNickOf(h));
    /** Ник и пароль, с которыми заходит помощник: свой из окна «Ники», а если пусто — твой ник из игры. */
    function helperIdentity(h) {
      const c = mainConn(), sl = slotOf(h);
      if (sl.nick) return { nickName: sl.nick, password: sl.hasPass ? sl.nickPass : '' };
      return { nickName: c.nickname || '', password: c.password };
    }
    // ВАЖНО: x/y/r клетки обновляются только при отрисовке. У помощников отрисовка выключена,
    // поэтому берём координаты прямо из сетевых данных (nx/ny/nr).
    const nx = (c) => (Number.isFinite(c.nx) ? c.nx : c.x);
    const ny = (c) => (Number.isFinite(c.ny) ? c.ny : c.y);
    const nr = (c) => (Number.isFinite(c.nr) && c.nr > 0 ? c.nr : c.r);
    const massOf = (app, c) => { const m = app._getCellMass(c); return m > 0 ? m : Math.round(nr(c) * nr(c) / 100); };
    const nickOf = (app, c) => (app.playerNicks && app.playerNicks.get(c.playerId ?? c._playerId)) || c._mainName || c._name || '';
    const view = (app, c) => ({ id: c.id, x: nx(c), y: ny(c), r: nr(c), mass: massOf(app, c) });
    const pidOf = (c) => c.playerId ?? c._playerId ?? 0;
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const ourPids = () => {
      const s = new Set();
      helpers.forEach((h) => h.session && h.session.net.pid && s.add(h.session.net.pid));
      if (PD.sessions.has(2)) s.add(PD.sessions.get(2).net.pid);
      return s;
    };
    /** Свои клетки окна (сетевые координаты). */
    function ownedCells(app) {
      const out = [];
      for (const id of app.ownedCells) {
        const c = app.cellsByID.get(id);
        if (c && !c.destroyed) out.push(view(app, c));
      }
      return out;
    }
    const sumMass = (cells) => Math.round(cells.reduce((m, c) => m + c.mass, 0));
    const nearest = (list, from) => {
      let best = null, bd = Infinity;
      for (const c of list) { const d = dist(c, from); if (d < bd) { bd = d; best = c; } }
      return best;
    };

    // ---------- снимок мира: один проход по клеткам всех окон за тик ----------
    // Раньше каждый помощник сам перебирал все клетки всех окон (и не один раз) каждые 40 мс.
    // Теперь один проход на тик, дальше всё берётся из снимка.
    let world = { byNick: new Map(), others: [], viruses: new Map(), feeders: new Map(), food: [], at: -1 };
    const feederMem = new Map();
    // режим компаньона: свой (выдал админ / задан для этого слота) или общий для всех
    const MODES = ['feed', 'stand', 'spread', 'scout', 'selffeed', 'farm', 'exp'];
    const pour = { until: 0, by: '' }; // «🌊 Общий влив» (EXP): компаньоны идут вливать в приниматора
    const pourOn = () => pour.until > performance.now();
    const modeOf0 = (h) => { const m = h && slotOf(h).mode; return MODES.includes(m) ? m : cfg.sfOn && cfg.cmode !== 'farm' && cfg.cmode !== 'exp' ? 'selffeed' : cfg.cmode || 'feed'; };
    const modeOf = (h) => { const m = modeOf0(h); return m === 'exp' && pourOn() ? 'feed' : m; };
    const anyExp = () => cfg.cmode === 'exp' || cfg.slots.some((sl) => sl.mode === 'exp') || /hardcoreexp|hardexp/i.test(String(PD.primary.net.wsServer || ''));
    const farmZones = {}; // фарм: общая на всех компаньонов память по участкам (где шла масса, кто где) // EXP: id кормушки → где она и сколько весит (последнее, что видели)
    function buildWorld() {
      const exclude = ourPids();
      const players = new Map(), viruses = new Map(), food = new Map(), feeders = new Map();
      PD.sessions.forEach((s) => {
        const app = s.app;
        if (!app) return;
        if (app.cells) {
          for (const c of app.cells) {
            if (c.destroyed) continue;
            if (c.cellType === 'playerCell') {
              if (players.has(c.id) || exclude.has(pidOf(c))) continue;
              players.set(c.id, { ...view(app, c), nick: norm(nickOf(app, c)), pid: pidOf(c) });
            } else if (c.cellType === 'virusCell') {
              if (viruses.has(c.id) || feeders.has(c.id)) continue;
              const v = view(app, c);
              // EXP: кормушки («пиццы») — тоже virusCell, но от ~200 массы (обычный вирус — 100); это не вирусы
              if (anyExp() && v.mass >= 180) feeders.set(c.id, v); else viruses.set(c.id, v);
            }
          }
        }
        if (app.foodByID) {
          app.foodByID.forEach((f, id) => {
            if (!f || food.has(id) || !Number.isFinite(nx(f))) return;
            food.set(id, { x: nx(f), y: ny(f), r: nr(f) || 0, t: f.cellType });
          });
        }
      });
      const byNick = new Map();
      const others = [...players.values()];
      for (const c of others) {
        if (!byNick.has(c.nick)) byNick.set(c.nick, []);
        byNick.get(c.nick).push(c);
      }
      world = { byNick, others, viruses, feeders, food: [...food.values()], at: performance.now(), motion: world.motion || new Map() };
      // кормушки стоят на месте — помним их, даже когда не видно
      const tnow = Date.now();
      for (const f of feeders.values()) feederMem.set(f.id, { id: f.id, x: f.x, y: f.y, r: f.r, mass: f.mass, seen: tnow });
      for (const [id, f] of feederMem) if (tnow - f.seen > 120000) feederMem.delete(id);
      // скорость хозяев (для упреждения: делиться туда, где ты будешь, а не где был)
      const nicks = new Set([...helpers.values()].map((h) => targetNickOf(h)));
      const now = world.at;
      for (const nick of nicks) {
        const cells = byNick.get(nick);
        if (!cells || !cells.length) continue;
        let x = 0, y = 0, m = 0;
        for (const c of cells) { x += c.x * c.mass; y += c.y * c.mass; m += c.mass; }
        x /= m; y /= m;
        const prev = world.motion.get(nick);
        let vx = 0, vy = 0;
        if (prev && now - prev.t < 1000) { const dt = Math.max(0.02, (now - prev.t) / 1000); vx = prev.vx * 0.7 + ((x - prev.x) / dt) * 0.3; vy = prev.vy * 0.7 + ((y - prev.y) / dt) * 0.3; }
        if (Math.hypot(vx, vy) > 3000) { vx = 0; vy = 0; } // скачок (новая часть) — не скорость
        world.motion.set(nick, { x, y, t: now, vx, vy });
      }
    }

    /** Клетки игрока с ником nick из всех окон (основное видит больше помощника). */
    const targetCells = (nick) => (nick && world.byNick.get(nick)) || [];
    const viruses = () => world.viruses;

    /** Точка за вирусом на линии «часть → вирус»: выстрел вируса полетит в часть. */
    function standPoint(part, virus, myR) {
      const dx = virus.x - part.x, dy = virus.y - part.y;
      const len = Math.hypot(dx, dy) || 1;
      const k = virus.r + myR + cfg.virusGap;
      return { x: virus.x + (dx / len) * k, y: virus.y + (dy / len) * k };
    }

    // ---------- охота с вирусом и «характер» кормильца ----------
    const rnd = (a, b) => a + Math.random() * (b - a);
    const rndInt = (a, b) => Math.floor(rnd(a, b + 1));
    function pickWeighted(w) {
      const entries = Object.entries(w).filter(([, v]) => v > 0);
      let r = Math.random() * entries.reduce((sum, [, v]) => sum + v, 0);
      for (const [k, v] of entries) { if ((r -= v) <= 0) return k; }
      return entries.length ? entries[0][0] : 'approach';
    }
    /** Центр и «радиус» группы своих кусков (1 кусок или 64 — неважно). */
    function clusterOf(me) {
      let x = 0, y = 0, m = 0;
      for (const c of me) { x += c.x * c.mass; y += c.y * c.mass; m += c.mass; }
      const ctr = { x: x / m, y: y / m };
      let r = 0;
      for (const c of me) r = Math.max(r, dist(c, ctr) + c.r);
      return { ...ctr, r, mass: m };
    }
    /** Какие части уже кто-то колет — чтобы двое не лезли к одной. */
    const claimedParts = new Map(); // partId -> helperId
    /** Часть 22 500–32 500 (не занятая другим) и выгодный вирус в большом радиусе — далёкий подгоним выстрелами. */
    /** Кто сейчас реально колет (живые помощники в охоте) — без отдельных «броней», которые могли зависнуть. */
    function liveHunters(except) {
      return [...helpers.values()].filter((x) => x !== except && x.fstate === 'hunt' && x.plan && x.session && x.status === 'alive');
    }
    /** Точку укола можно занять: там нет твоей крупной части (съест помощника) и другого вируса. */
    function standFree(part, v, from, targets) {
      const sp = standPoint(part, v, from.r);
      for (const o of targets) if (o.id !== part.id && o.mass >= from.mass * 1.15 && dist(sp, o) < o.r + from.r * 0.6 + 60) return false;
      for (const v2 of viruses().values()) if (v2.id !== v.id && dist(sp, v2) < v2.r + from.r + 40) return false;
      return true;
    }
    /** Срок на укол: дорога + запас; каждый успешный выстрел/перекид продлевает. Не уложился — бросает. */
    function huntDeadline(h, cl, part, virus, now) {
      const d = part && virus ? dist(cl, standPoint(part, virus, cl.r)) : 4000;
      h.huntDeadline = now + 6000 + Math.min(14000, d * 1.1);
      h.detWp = null; h.det = null; // новая цель — старый обход забываем
    }
    function assignRecv(h, me, now) {
      const list = recvList();
      if (list.length < 2) { const n = list[0] || ''; if (h.recvNick !== n) { h.recvNick = n; h.feedPartId = null; h.plan = null; } return; }
      if (h.recvNick && list.includes(h.recvNick) && now - (h.recvAt || 0) < 6000 && !isSat(h.recvNick, now)) return;
      const from = centerOf(me);
      const load = new Map();
      helpers.forEach((x) => { if (x !== h && x.status === 'alive' && x.recvNick) load.set(x.recvNick, (load.get(x.recvNick) || 0) + 1); });
      let best = null, bs = Infinity;
      list.forEach((n, k) => {
        const cells = world.byNick.get(n);
        let d = 20000; // не видно — далеко
        if (cells && cells.length) { d = Infinity; for (const c of cells) d = Math.min(d, Math.max(0, dist(c, from) - c.r)); }
        const sc = d + (isSat(n, now) ? 30000 : 0) + (load.get(n) || 0) * 3500 - (n === h.recvNick ? 900 : 0) - ((h.index - 1) % list.length === k ? 1 : 0);
        if (sc < bs) { bs = sc; best = n; }
      });
      if (best !== h.recvNick) { h.recvNick = best; h.feedPartId = null; h.plan = null; }
      h.recvAt = now;
    }
    // Все твои части (или приниматора) в лимите — масса сгорит. Колющие (сколько задано «Колют») остаются
    // у тебя, остальные кормят ближайшего игрока нашего клиента (клан), а нет — похожего по массе игрока
    // рядом, у кого есть куда влить. Как только у тебя появилась незаполненная часть — сразу обратно к тебе.
    // «Масса не растёт»: компаньоны отдают, а у приниматора сумма масс за 2,5 с почти не прибавилась — значит
    // свободных частей нет (куски сгорают в полных). Тогда сразу: колоть вирусом или лезть между частей и
    // вливать в середину; через 6 с проверяем снова. Работает на любом лимите: 12 500, 22 500, 32 500 и т.д.
    const satMem = new Map(); // ник → { give: сколько отдали всего, s: [{t, own, give}], until, n }
    const satOf = (nick) => { let x = satMem.get(nick); if (!x) satMem.set(nick, x = { give: 0, s: [], until: 0, n: 0 }); return x; };
    const isSat = (nick, now) => { const x = nick && satMem.get(nick); return !!x && x.until > now; };
    function satNote(h, me, myMass, now) {
      const prev = h.satM; h.satM = me.length ? myMass : null;
      if (prev == null || !me.length || modeOf(h) !== 'feed' || cfg.parked) return;
      const nick = targetNickOf(h);
      const cells = nick && world.byNick.get(nick);
      if (!cells || !cells.length) return;
      const drop = prev - myMass;
      if (!(drop > 0 && drop < prev * 0.7)) return; // смерть/респаун не считаем
      const c0 = centerOf(me); let d = Infinity;
      for (const c of cells) d = Math.min(d, dist(c, c0) - c.r);
      if (d < 1500) satOf(nick).give += drop; // отдал рядом с ним — это масса для него
    }
    let satEvalAt = 0;
    function satEval(now) {
      if (now - satEvalAt < 200) return;
      satEvalAt = now;
      forgetCapIfBigger();
      for (const [nick, x] of satMem) {
        const cells = world.byNick.get(nick);
        if (!cells || !cells.length) { x.s.length = 0; continue; }
        let own = 0; for (const c of cells) own += c.mass;
        const last = x.s[x.s.length - 1];
        if (!last || now - last.t >= 250) x.s.push({ t: now, own, give: x.give });
        while (x.s.length > 2 && now - x.s[1].t >= 2500) x.s.shift();
        const a = x.s[0];
        if (now - a.t < 2500 || x.until > now) continue;
        const given = x.give - a.give;
        if (given < 1200) continue;
        const gained = own - a.own + a.own * 0.0022 * (now - a.t) / 1000; // + естественное таяние массы
        if (gained < given * 0.3) { x.n = Math.min(3, x.n + 1); x.until = now + 6000; x.s.length = 0; learnCap(cells); }
        else if (gained > given * 0.6) x.n = 0;
      }
    }
    function updateCapAlt(h, me, now) {
      if (modeOf(h) !== 'feed' || cfg.cmd.noWaste === false || !cfg.capFeedOthers) { h.capAlt = null; return; }
      const own = world.byNick.get(ownerNickOf(h)) || [];
      const full = own.length > 0 && (own.every(isCapped) || isSat(ownerNickOf(h), now));
      if (!full) { if (h.capAlt) { h.capAlt = null; h.feedPartId = null; h.plan = null; } return; }
      if (explodeOn() && viruses().size) {
        const lvl = Math.max(1, Math.min(4, Number(cfg.huntLevel) || 1));
        const order = [...helpers.values()].filter((x) => x.status === 'alive').sort((a, b) => a.index - b.index);
        if (order.indexOf(h) > -1 && order.indexOf(h) < lvl) { if (h.capAlt) { h.capAlt = null; h.plan = null; } return; }
      }
      if (h.capAlt && now - (h.capAltAt || 0) < 6000 && world.byNick.has(h.capAlt)) return;
      const cl = clusterOf(me);
      let bigPiece = 0; for (const c of me) bigPiece = Math.max(bigPiece, c.mass);
      let ownMass = 0; for (const c of own) ownMass += c.mass;
      const ours = new Set(cfg.slots.map((sl) => norm(sl.nick || '')).filter(Boolean)); ours.add(ownerNickOf(h));
      let best = null, bs = Infinity;
      for (const [nick, cells] of world.byNick) {
        if (!nick || ours.has(nick) || isSat(nick, now)) continue;
        if (cells.some((c) => { try { return typeof window.__pdcIsClanHelper === 'function' && window.__pdcIsClanHelper(c.pid); } catch { return false; } })) continue; // компаньонов клана не кормим
        const open = cells.filter((c) => !isCapped(c) && c.mass >= bigPiece * 0.7); // есть часть, которая съест наш кусок
        if (!open.length) continue;
        let m = 0; for (const c of cells) m += c.mass;
        let d = Infinity; for (const c of open) d = Math.min(d, dist(c, cl) - c.r);
        if (d > 7000) continue;
        const clan = extFriend(cells[0]);
        const sim = Math.abs(Math.log((m + 1) / (ownMass + 1))); // похожий по массе — лучше
        const sc = d + (clan ? -4000 : 0) + sim * 1200 + (nick === h.capAlt ? -800 : 0);
        if (sc < bs) { bs = sc; best = nick; }
      }
      if (best !== h.capAlt) { h.capAlt = best; h.capAltAt = now; h.feedPartId = null; h.plan = null; }
    }
    // кормим другого игрока, пока ты весь в лимите: к нему — в обход твоих полных частей (куски в них сгорят),
    // вплотную — пробел (если на линии пробела нет полных частей), иначе W
    function capAltTick(h, me, big, myMass, now, rawMove) {
      const net = h.session.net;
      const cells = world.byNick.get(h.capAlt) || [];
      const cl = clusterOf(me);
      let bigPiece = 0; for (const c of me) bigPiece = Math.max(bigPiece, c.mass);
      const open = cells.filter((c) => !isCapped(c) && c.mass >= bigPiece * 0.7);
      if (!open.length || isSat(h.capAlt, now)) { h.capAlt = null; return false; }
      const part = nearest(open, cl);
      const obst = [...(world.byNick.get(ownerNickOf(h)) || []), ...cells.filter((c) => isCapped(c))];
      // первая полная часть на пути — обходим по касательной с той стороны, где мы
      const blocker = (from, to, pad) => {
        let best = null, bd = Infinity;
        const dx = to.x - from.x, dy = to.y - from.y, L2 = dx * dx + dy * dy || 1;
        for (const o of obst) {
          const t = Math.max(0, Math.min(1, ((o.x - from.x) * dx + (o.y - from.y) * dy) / L2));
          const px = from.x + dx * t, py = from.y + dy * t;
          if (Math.hypot(o.x - px, o.y - py) < o.r + pad) { const d = t * Math.sqrt(L2); if (d < bd) { bd = d; best = o; } }
        }
        return best;
      };
      const d = dist(cl, part) || 1, edge = d - part.r - cl.r;
      const ux = (part.x - cl.x) / d, uy = (part.y - cl.y) / d;
      const st = h.ca || (h.ca = { lastSplit: 0, lastW: 0 });
      const b = blocker(cl, part, cl.r + 160);
      if (b) {
        // полные части стоят кучей — обходим всю кучу целиком (иначе, обогнув одну, влетим в соседнюю)
        const grp = [b];
        for (let k = 0; k < grp.length; k++) for (const o of obst) if (!grp.includes(o) && dist(o, grp[k]) < o.r + grp[k].r + cl.r * 2 + 300) grp.push(o);
        let gx = 0, gy = 0; for (const o of grp) { gx += o.x; gy += o.y; } gx /= grp.length; gy /= grp.length;
        let R = 0; for (const o of grp) R = Math.max(R, Math.hypot(o.x - gx, o.y - gy) + o.r);
        const R2 = R + cl.r + 380;
        const th = Math.atan2(cl.y - gy, cl.x - gx), tt = Math.atan2(part.y - gy, part.x - gx);
        let dA = tt - th; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA < -Math.PI) dA += 2 * Math.PI;
        const dc = Math.hypot(cl.x - gx, cl.y - gy);
        const a2 = th + Math.sign(dA || 1) * Math.min(Math.abs(dA), 0.65);
        const rr = dc < R2 ? R2 + 250 : R2; // слишком близко к куче — сначала отойти наружу
        rawMove({ x: gx + Math.cos(a2) * rr, y: gy + Math.sin(a2) * rr });
        h.mode = `ты в лимите — несёт ${h.capAlt}, обходит твои части`;
        return true;
      }
      if (edge > 280) { rawMove({ x: part.x, y: part.y }); h.mode = `ты в лимите — несёт массу ${h.capAlt}`; return true; }
      if (edge < 50) { rawMove({ x: cl.x - ux * 2000, y: cl.y - uy * 2000 }); h.mode = `кормит ${h.capAlt} — отходит`; return true; }
      const nose = { x: big.x + ux * 30, y: big.y + uy * 30 };
      rawMove(nose);
      const canSplit = me.length < 16 && bigPiece / 2 * 1.3 < part.mass && !blocker(big, { x: big.x + ux * (edge + part.r * 2), y: big.y + uy * (edge + part.r * 2) }, 80);
      if (canSplit && myMass > 400 && now - st.lastSplit > 450) { net.sendSplit(); st.lastSplit = now; }
      else if (now - st.lastW >= cfg.ejectIntervalMs) { net.sendEject(); st.lastW = now; }
      h.mode = `ты в лимите — кормит ${h.capAlt}`;
      return true;
    }
    /** Все части приниматора полные (или масса не растёт): лезем между его частей к середине кучи
     *  (по самому свободному проходу, не касаясь частей) и W в середину — масса ложится внутри, а не у чужих. */
    function middlePour(h, me, big, parts, now, rawMove) {
      if (!parts.length || !big) return false;
      const net = h.session.net;
      let gx = 0, gy = 0, M = 0;
      for (const c of parts) { gx += c.x * c.mass; gy += c.y * c.mass; M += c.mass; }
      const goal = { x: gx / M, y: gy / M };
      const clear = (p) => { let w = Infinity; for (const o of parts) w = Math.min(w, dist(o, p) - (o.r - big.r * 0.2)); return w; }; // > 0 — не съедят
      const here = clear(big);
      const dG = dist(big, goal) || 1;
      let best = null, bs = -Infinity;
      for (let k = 0; k < 36; k++) {
        const a = (k / 36) * 2 * Math.PI, ux = Math.cos(a), uy = Math.sin(a);
        const L = Math.min(dG, 1400);
        let free = 0;
        for (let t = 50; t <= L; t += 50) { if (clear({ x: big.x + ux * t, y: big.y + uy * t }) < 60) break; free = t; }
        const prog = ((goal.x - big.x) * ux + (goal.y - big.y) * uy) / dG;
        const sc = free * prog;
        if (sc > bs) { bs = sc; best = { ux, uy, free }; }
      }
      if (here < 40) { // прижали — отойти от ближайшей части
        let n = null, nd = Infinity; for (const o of parts) { const d = dist(o, big) - o.r; if (d < nd) { nd = d; n = o; } }
        const d = dist(n, big) || 1;
        rawMove({ x: big.x + (big.x - n.x) / d * 800, y: big.y + (big.y - n.y) / d * 800 });
        h.mode = 'в лимите — отходит от твоей части';
        return true;
      }
      if (best && bs > 90 && dG > 220) { // есть проход глубже — лезем
        rawMove({ x: big.x + best.ux * (best.free + 150), y: big.y + best.uy * (best.free + 150) });
        h.mode = me.length > 1 ? `лезет между твоих частей в середину (${me.length} ч.)` : 'лезет между твоих частей в середину';
        return true;
      }
      rawMove(goal); // глубже некуда — W в середину кучи
      const st = h.mid || (h.mid = { lastW: 0 });
      if (now - st.lastW >= cfg.ejectIntervalMs) { net.sendEject(); st.lastW = now; }
      h.mode = 'в лимите — вливает в середину (W)';
      return true;
    }
    /** «Отдавать всем»: ближайший к компаньону игрок (по нику), у кого всех частей в сумме ≥ feedAllMin.
     *  Цель держим хотя бы 3 с и не меняем на «чуть ближе» — чтобы не метаться между игроками. */
    function pickAllTarget(h, me, now) {
      const from = centerOf(me);
      const ours = new Set(cfg.slots.map((sl) => norm(sl.nick || '')).filter(Boolean)); // свои ники компаньонов
      let best = null, bd = Infinity, curD = Infinity;
      const list = !cfg.feedAll ? new Set([ownerNickOf(h), ...(cfg.feedList || []).map(norm)].filter(Boolean)) : null;
      for (const [nick, cells] of world.byNick) {
        if (!nick || ours.has(nick)) continue;
        if (list && !list.has(nick)) continue; // режим «список»: только ты и прописанные ники
        if (isSat(nick, now) && list && list.size > 1) continue; // масса у него не растёт — пока другому
        let m = 0, d = Infinity;
        for (const c of cells) { m += c.mass; d = Math.min(d, dist(c, from) - c.r); }
        if (!list && m < cfg.feedAllMin) continue;
        if (nick === h.allTarget) curD = d;
        if (d < bd) { bd = d; best = nick; }
      }
      const keep = h.allTarget && curD < Infinity && (now - (h.allTargetAt || 0) < 3000 || curD <= bd * 1.3 + 500);
      if (keep) return;
      if (best !== h.allTarget) { h.allTarget = best; h.allTargetAt = now; h.feedPartId = null; }
    }
    /** Как колоть — каждый раз по-разному, как человек:
     *  solo — одним шаром встал за вирусом и W;
     *  fan  — подошёл, распробелился веером поперёк линии (2–4 куска рядом) и W из всех кусков сразу;
     *  по дороге к вирусу иногда 1–2 пробела вперёд (не ползёт одним шаром). */
    function pickHuntStyle(h, from) {
      const mass = from.mass || 0;
      if (HUMAN()) return { style: 'line', fanSplits: 0, travelSplits: 0, fanDone: 0 }; // живые руки: подплыл одним шаром и зажал W
      // турбо — «бешеный укол», как на видео: всегда веером на 3–4 куска и W из всех сразу, без раздумий
      // 16–32 куска: одно нажатие W — и из всех сразу летит в вирус, он стреляет мгновенно (как у тебя на видео).
      // Варианты каждый раз немного разные: сколько раз делиться и сколько пробелов по дороге.
      if (speedP().rage && mass >= 900) {
        const n = mass >= 4000 ? (Math.random() < 0.6 ? 5 : 4) : mass >= 2000 ? 4 : 3;
        return { style: 'fan', fanSplits: n, travelSplits: Math.random() < 0.7 ? 2 : 1, fanDone: 0, rage: true };
      }
      const fanOk = mass >= 1800;
      const style = fanOk && Math.random() < 0.55 ? 'fan' : 'solo';
      return { style, fanSplits: style === 'fan' ? (mass >= 6000 && Math.random() < 0.5 ? 2 : 1) : 0, travelSplits: Math.random() < 0.65 ? rndInt(1, 2) : 0, fanDone: 0 };
    }
    function findHuntPlan(h, from, targets, radius = cfg.virusSearchRadius) {
      if (cfg.feedAll && targetNickOf(h) !== ownerNickOf(h)) return null; // чужим (режим «всем») части не колем — только кормим
      const vs = [...viruses().values()];
      if (!vs.length) return null;
      const hunters = liveHunters(h);
      // колет всегда один: если у этого хозяина уже кто-то колет — этот не идёт
      const owner = targetNickOf(h);
      const lvl = Math.max(1, Math.min(4, Number(cfg.huntLevel) || cfg.maxHunters || 1));
      if (hunters.filter((x) => targetNickOf(x) === owner).length >= lvl) return null;
      const perPartMax = lvl >= 3 ? 2 : 1; // при 3–4 колющих одну полную часть могут колоть двое (разными вирусами)
      const usedV = new Set(hunters.map((x) => x.plan.virusId));
      const perPart = new Map();
      hunters.forEach((x) => perPart.set(x.plan.partId, (perPart.get(x.plan.partId) || 0) + 1));
      const parts = targets
        .filter((c) => inPopRange(c.mass))
        .filter((c) => (perPart.get(c.id) || 0) < perPartMax)
        // сначала части в лимите (туда вливать бесполезно), потом ближние
        .sort((a, b) => (isCapped(b) - isCapped(a)) || (perPart.get(a.id) || 0) - (perPart.get(b.id) || 0) || dist(a, from) - dist(b, from));
      for (const part of parts) {
        let best = null, score = Infinity;
        for (const v of vs) {
          if (usedV.has(v.id)) continue; // этим вирусом уже колет другой
          if (!standFree(part, v, from, targets)) continue; // место для укола занято твоей частью / другим вирусом
          const gap = dist(v, part) - part.r - v.r;
          if (gap <= 0 || gap > radius) continue;
          const sc = gap * 0.55 + dist(v, from) * 0.45; // удобный и для части, и для помощника (хоть за спиной)
          if (sc < score) { score = sc; best = v; }
        }
        if (best) return { partId: part.id, virusId: best.id, hops: 0, ...pickHuntStyle(h, from) };
      }
      return null;
    }
    /** Новый вирус после выстрела: улетел от старого в сторону части. */
    function nextVirusAfterHop(oldVirus, part, h) {
      // новый вирус: появился рядом со старым и ближе к части (направление не требуем — часть могла сдвинуться)
      const used = new Set(liveHunters(h).map((x) => x.plan.virusId));
      let best = null, bd = Infinity;
      const oldGap = dist(oldVirus, part);
      for (const v of viruses().values()) {
        if (v.id === oldVirus.id || used.has(v.id)) continue;
        const toPart = dist(v, part), fromOld = dist(v, oldVirus);
        if (fromOld < 5000 && toPart < oldGap - 50 && toPart < bd) { bd = toPart; best = v; }
      }
      return best;
    }

    // Темперамент пробелов: резкий — часто и много, спокойный — реже и меньше.
    const TEMPER = {
      sharp: { gap: [0.3, 0.55], extra: [1, 3], rebursts: 2, label: 'резко' },
      normal: { gap: [0.8, 1.4], extra: [-1, 1], rebursts: 0, label: '' },
      calm: { gap: [1.3, 2.0], extra: [-2, 0], rebursts: 0, label: 'спокойно' },
    };
    function pickTemper() {
      if (cfg.recordMode || cfg.splitStyle === 'sharp') return 'sharp';
      if (cfg.splitStyle === 'calm') return 'calm';
      return pickWeighted(cfg.temperWeights);
    }
    const temperOf = (h) => TEMPER[h.temper] || TEMPER.normal;
    /** Пауза до следующего пробела по темпераменту помощника. */
    // Темп: медленно — как было; средне — чуть быстрее серии; быстро — по 10 пробелов подряд и сразу в часть;
    // ультра — спавн по очереди почти без пауз, по 10 быстрых пробелов, сразу в часть и плюс колют.
    const SPEEDS = {
      slow: { gapMul: 1, burst: 0, sw: [120, 280], turn: 1, resp: [1000, 2000], delay: 250, stagger: 0 },
      mid: { gapMul: 0.65, burst: 0, burstAdd: 1, sw: [80, 170], turn: 0.65, resp: [600, 1300], delay: 120, stagger: 0 },
      fast: { gapFix: [0.35, 0.55], burst: 10, sw: [40, 100], turn: 0.35, resp: [350, 800], delay: 0, stagger: 0 },
      ultra: { gapFix: [0.25, 0.38], burst: 10, sw: [0, 50], turn: 0.18, resp: [200, 500], delay: 0, stagger: 0, pop: true },
      // турбо = как человек с 5 вкладками на пределе: переключение 8–25 мс, пробел каждые ~35–50 мс,
      // старт после смерти почти сразу; всё равно по одному (клавиши жмёт один компаньон за раз)
      turbo: { gapFix: [0.3, 0.45], burst: Number(globalThis.__pdcTB) || 6, sw: [8, 25], turn: 0.05, resp: [60, 160], delay: 0, stagger: 0, pop: true, spawnGap: [40, 90], farmGap: 45, rage: true },
    };
    // 2.9.4: темпов больше нет — у всех один «максимум»: колют надёжно, как в Ультра, а переключение,
    // респаун и серии — как в Турбо. Клавиши по-прежнему жмёт один компаньон за раз (как вкладки).
    SPEEDS.max = { gapFix: [0.3, 0.5], burst: 6, sw: [30, 80], turn: 0.08, resp: [120, 300], delay: 0, stagger: 0, pop: true, spawnGap: [60, 140], farmGap: 55 };
    const speedP = () => (globalThis.__pdcSpeed && SPEEDS[globalThis.__pdcSpeed]) || SPEEDS.max;
    const explodeOn = () => !!cfg.explode || !!speedP().pop;
    const splitGap = (h) => { const p = speedP(); if (p.gapFix) return cfg.splitIntervalMs * rnd(p.gapFix[0], p.gapFix[1]); const t = temperOf(h); return cfg.splitIntervalMs * rnd(t.gap[0], t.gap[1]) * p.gapMul; };
    /** Сколько пробелов в серии по темпераменту (максимум 10 — дальше сервер всё равно не делит). */
    const burstCount = (h) => { const p = speedP(); if (p.burst) return p.burst; const t = temperOf(h); return Math.max(1, Math.min(10, cfg.burstSplits + (p.burstAdd || 0) + rndInt(t.extra[0], t.extra[1]))); };

    // ---------- личный кабинет помощника ----------
    function csrfHeader() {
      const m = document.cookie.match(/(?:^|;\s*)pd_csrf=([^;]*)/);
      return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {};
    }

    /** Логин/пароль ЛК → токен (тот же запрос, что делает сам клиент). */
    async function fetchToken(login, pass) {
      const r = await fetch('/api/v/tynda', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...csrfHeader() },
        body: JSON.stringify({ id: login, password: pass }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!j || j.code !== 200 || !j.token) throw new Error(j && j.message ? j.message : 'неверный логин/пароль');
      return j.token;
    }

    async function ensureToken(h) {
      const sl = slotOf(h);
      if (!sl.login || !sl.pass) { h.token = ''; return true; } // без ЛК — как гость
      if (h.token && performance.now() - h.tokenAt < TOKEN_TTL_MS) return true;
      try {
        h.token = await fetchToken(sl.login.trim(), sl.pass);
        h.tokenAt = performance.now();
        return true;
      } catch (e) {
        h.token = '';
        h.status = 'rejected';
        h.note = 'ЛК: ' + e.message;
        return false;
      }
    }

    /**
     * Подключение помощника идёт с его токеном ЛК; у основного окна токен не меняется.
     * Раньше токен возвращался сразу после вызова connect(). Если клиент читает токен
     * асинхронно (после await или в onopen), помощник входил с токеном основного.
     * Теперь токен помощника держится, пока его сокет не откроется/закроется (макс. 8 с),
     * а основное окно при своём подключении всегда получает свой токен.
     */
    let mainToken; // токен основного окна, пока на месте него стоит токен помощника
    let tokenHolder = null; // какой помощник сейчас «держит» глобальный токен
    function releaseToken(h) {
      if (tokenHolder !== h) return;
      // если за это время токен сменил сам клиент (вход в ЛК основным) — не затираем
      if (window.__tyndaToken === h.heldToken) window.__tyndaToken = mainToken;
      tokenHolder = null;
      clearTimeout(h.tokenRelease);
    }
    function wrapConnect(h) {
      const net = h.session.net;
      const orig = net.connect;
      net.connect = function () {
        // без ЛК — как гость: пустой токен, а не токен основного окна (иначе помощник входил под твоим аккаунтом)
        if (tokenHolder && tokenHolder !== h) releaseToken(tokenHolder);
        if (!tokenHolder) mainToken = window.__tyndaToken;
        tokenHolder = h;
        h.heldToken = h.token || '';
        window.__tyndaToken = h.heldToken;
        clearTimeout(h.tokenRelease);
        h.tokenRelease = setTimeout(() => releaseToken(h), 8000);
        let ret;
        try { ret = orig.apply(this, arguments); }
        catch (e) { releaseToken(h); throw e; }
        // как только у помощника появился сокет — отпустим токен по его open/close
        const hook = () => {
          const ws = net.ws;
          if (!ws || tokenHolder !== h) return;
          if (ws.readyState === 1 || ws.readyState >= 2) { releaseToken(h); return; }
          const done = () => releaseToken(h);
          ws.addEventListener('open', () => setTimeout(done, 300), { once: true });
          ws.addEventListener('close', done, { once: true });
        };
        Promise.resolve(ret).then(hook, () => releaseToken(h));
        setTimeout(hook, 0);
        return ret;
      };
    }
    /** Основное окно подключается — на время его connect() всегда его собственный токен. */
    (function wrapMainConnect() {
      const net = PD.primary.net;
      if (!net || net.__pdmbWrapped) return;
      const orig = net.connect;
      net.connect = function () {
        if (tokenHolder) releaseToken(tokenHolder);
        return orig.apply(this, arguments);
      };
      net.__pdmbWrapped = true;
    })();

    // ---------- помощник ----------
    function makeCanvas(id) {
      const ref = document.getElementById('view');
      const cv = document.createElement('canvas');
      cv.id = 'pdmb-view-' + id;
      cv.className = ref ? ref.className : 'fixed left-0 top-0';
      cv.style.visibility = 'hidden';
      cv.style.pointerEvents = 'none';
      (ref && ref.parentElement ? ref.parentElement : document.body).insertBefore(cv, ref ? ref.nextSibling : null);
      return cv;
    }

    async function loginHelper(h) {
      const c = mainConn();
      const server = PD.primary.net.wsServer || c.server;
      if (!server || h.loggingIn) return;
      h.server = server;
      h.loggingIn = true;
      try {
        if (!(await ensureToken(h))) { reject(h, h.note); return; }
        if (!h.session) return;
        const { nickName, password } = helperIdentity(h);
        h.session.stores.connect.setState({ server, mode: c.mode, nickname: nickName, password, color: c.color, teamColor: c.teamColor });
        h.session.ui.handleLoginRequest(cfg.parked ? 'spectate' : 'player', { server, nickName, password, color: c.color });
        if (cfg.parked) h.parkedSpectAt = performance.now();
      } finally {
        h.loggingIn = false;
      }
    }

    function startHelper(index) {
      const id = HELPER_BASE_ID + index;
      if (helpers.has(id) || PD.sessions.has(id)) return;
      const canvas = makeCanvas(id);
      const session = PD.createSession(id, canvas);
      session.net.proxySource = PD.primary.net;
      patchRender(session);
      const h = {
        id, index, session, canvas, status: 'connecting', note: '', mode: '',
        wasAlive: false, lastEject: 0, lastSplit: 0, explodeDone: false, plan: null, phase: 'go', ejects: 0, vMax: 0,
        fstate: 'start', burstLeft: 0, stateAt: 0, explodeCdUntil: 0,
        respawnTimer: null, server: '', opened: false, startedAt: performance.now(), closedAt: 0, ready: false,
        attempts: 0, closes: 0, lastClose: '', ws: null, retryAt: 0, token: '', tokenAt: 0, loggingIn: false,
      };
      helpers.set(id, h);
      lastStartAt = performance.now();
      wrapConnect(h);
      const origOnClose = session.net.onClose;
      session.net.onClose = function (e) {
        if (e && typeof e.code === 'number') h.lastClose = e.code + (e.reason ? ' ' + e.reason : '');
        return origOnClose.apply(this, arguments);
      };
      session.ready.then(() => { h.ready = true; h.startedAt = performance.now(); }).catch(() => { h.status = 'error'; });
      humanize(h);
    }

    // =================== «ЖИВЫЕ РУКИ» (2.10): компаньон шлёт серверу ровно то, что шлёт настоящий клиент игрока ===================
    // Под всей логикой: логика говорит «хочу мышь сюда / пробел / W», а наружу уходит как у человека с вкладками:
    //  • мышь — точка на экране (в пределах монитора), едет плавно (разгон-торможение, лёгкий перелёт, дрожание руки);
    //    серверу шлётся как в игре: 30 раз/с и только если сдвинулась, = (мышь − центр экрана)/зум + камера;
    //  • мышью и клавишами управляет одна «вкладка» за раз; в остальных курсор замер (шар плывёт туда же),
    //    а фоновая вкладка шлёт мышь раз в ~1 с (так браузер тормозит фоновые вкладки);
    //  • перед каждым пробелом/W — сначала мышь (как onMouseMove() в игре); пробелы не чаще, чем может палец
    //    (~0,1–0,2 с между нажатиями); W зажатый — пакетом «авто-W вкл/выкл», как в игре;
    //  • переключение вкладки 0,12–0,3 с, реакция 0,15–0,3 с, после смерти «Играть» через 0,45–1,1 с.
    const HUMAN = () => cfg.humanInput !== false;
    const scr = () => ({ w: Math.max(800, window.innerWidth || 1920), h: Math.max(500, window.innerHeight || 1080) });
    const lognorm = (mean, sd) => { const u = Math.max(1e-6, Math.random()), v = Math.random(); const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); const s2 = Math.log(1 + (sd * sd) / (mean * mean)); return Math.exp(Math.log(mean) - s2 / 2 + Math.sqrt(s2) * z); };
    function camOf(h) { // камера игрока: центр своих клеток (по массе), зум — как у человека (видно ~3 своих размера)
      const app = h.session && h.session.app; if (!app) return null;
      let x = 0, y = 0, m = 0, R = 0;
      const cells = [];
      for (const id of app.ownedCells || []) { const c = app.cellsByID && app.cellsByID.get && app.cellsByID.get(id); if (c) cells.push(c); }
      if (!cells.length) return null;
      for (const c of cells) { const mm = Math.max(1, (c.r || 10) ** 2); x += c.x * mm; y += c.y * mm; m += mm; }
      x /= m; y /= m;
      for (const c of cells) R = Math.max(R, Math.hypot(c.x - x, c.y - y) + (c.r || 10));
      const S = scr(), half = Math.max(1500, R * 3.2);
      const hm = h.hm; const zs = (S.w / 2) / half;
      hm.zoom = hm.zoom ? hm.zoom + (zs - hm.zoom) * 0.08 : zs; // зум меняется плавно, как колесо
      hm.cam = hm.cam ? { x: hm.cam.x + (x - hm.cam.x) * 0.35, y: hm.cam.y + (y - hm.cam.y) * 0.35 } : { x, y }; // камера догоняет
      return { x: hm.cam.x, y: hm.cam.y, s: hm.zoom };
    }
    function humanize(h) {
      const net = h.session && h.session.net; if (!net || net.__pdcHuman) return;
      net.__pdcHuman = true;
      const raw = { mm: net.sendMouseMove.bind(net), sp: net.sendSplit.bind(net), ej: net.sendEject.bind(net),
        aes: typeof net.sendAutoEjectStart === 'function' ? net.sendAutoEjectStart.bind(net) : null,
        aet: typeof net.sendAutoEjectStop === 'function' ? net.sendAutoEjectStop.bind(net) : null };
      const S = scr();
      h.hm = { raw, sx: S.w / 2 + rnd(-40, 40), sy: S.h / 2 + rnd(-40, 40), goal: null, seg: null, last: null, lastAt: 0, keys: 0, keyWantAt: 0,
        nextKeyAt: 0, ejWantAt: 0, ejHeld: false, nextEjAt: 0, focusAt: 0, readyAt: 0, steerAt: 0, trem: rnd(0, 1000) };
      net.sendMouseMove = function (x, y) { if (!HUMAN()) return raw.mm(x, y); h.hm.goal = { x, y }; h.hm.goalAt = performance.now(); };
      net.sendSplit = function () { if (!HUMAN()) return raw.sp(); const hm = h.hm; const now = performance.now(); if (hm.keys < 8) hm.keys++; hm.keyWantAt = now; wantHands(h, now); };
      net.sendEject = function () { if (!HUMAN()) return raw.ej(); const hm = h.hm; const now = performance.now(); hm.ejWantAt = now; wantHands(h, now); };
    }
    // экранная точка, куда «рука» тянет мышь: цель логики → в экран, но не дальше края монитора
    function goalScreen(h, cam) {
      const hm = h.hm, S = scr();
      if (!hm.goal || !cam) return null;
      let gx = S.w / 2 + (hm.goal.x - cam.x) * cam.s, gy = S.h / 2 + (hm.goal.y - cam.y) * cam.s;
      const mx = 6, dx = gx - S.w / 2, dy = gy - S.h / 2;
      const k = Math.min(1, (S.w / 2 - mx) / Math.max(1, Math.abs(dx)), (S.h / 2 - mx) / Math.max(1, Math.abs(dy)));
      return { x: S.w / 2 + dx * k, y: S.h / 2 + dy * k };
    }
    function humanStep(h, now, focused) {
      const hm = h.hm; if (!hm) return;
      let cam;
      if (focused || !hm.camFrozen) { cam = camOf(h); if (cam) hm.camFrozen = { ...cam }; }
      else cam = hm.camFrozen; // фоновая вкладка: камера замерла вместе с картинкой
      const net = h.session.net;
      // --- мышь ---
      if (focused && now >= hm.focusAt) {
        const g = goalScreen(h, cam);
        if (g) {
          const jump = hm.seg ? Math.hypot(g.x - hm.seg.tx, g.y - hm.seg.ty) : Infinity;
          if (hm.seg && jump <= 120) { // цель чуть сдвинулась — рука просто доводит, жест не начинается заново
            const dx = g.x - hm.seg.tx, dy = g.y - hm.seg.ty; hm.seg.tx += dx; hm.seg.ty += dy; hm.seg.ox += dx; hm.seg.oy += dy;
          }
          if (jump > 120) { // новый «жест»: длительность по закону Фиттса + немного перелёта
            const D = Math.hypot(g.x - hm.sx, g.y - hm.sy);
            const T = Math.max(60, (80 + 110 * Math.log2(1 + D / 40)) * rnd(0.8, 1.25));
            const ov = D > 150 ? rnd(0.02, 0.07) : 0;
            hm.seg = { x0: hm.sx, y0: hm.sy, tx: g.x, ty: g.y, ox: g.x + (g.x - hm.sx) * ov, oy: g.y + (g.y - hm.sy) * ov, t0: now, T };
          }
          const sg = hm.seg, u = Math.min(1, (now - sg.t0) / sg.T);
          const mj = (t) => t * t * t * (10 - 15 * t + 6 * t * t); // минимальный рывок
          let px, py;
          if (u < 0.85) { const v = mj(u / 0.85); px = sg.x0 + (sg.ox - sg.x0) * v; py = sg.y0 + (sg.oy - sg.y0) * v; }
          else { const v = mj((u - 0.85) / 0.15); px = sg.ox + (sg.tx - sg.ox) * v; py = sg.oy + (sg.ty - sg.oy) * v; }
          hm.trem += 0.03; // дрожание руки ~1 px
          hm.sx = px + Math.sin(hm.trem * 7.3) * 0.6 + Math.sin(hm.trem * 3.1) * 0.5;
          hm.sy = py + Math.cos(hm.trem * 6.1) * 0.6 + Math.sin(hm.trem * 2.3) * 0.5;
          hm.settled = u >= 1 || Math.hypot(g.x - hm.sx, g.y - hm.sy) < 25;
        }
      }
      const rate = focused ? 1000 / 30 : rnd(900, 1150); // активная вкладка — 30/с, фоновая — ~1/с
      const sendAim = (force) => {
        if (!cam) return;
        const S = scr();
        const ax = Math.floor((hm.sx - S.w / 2) / cam.s + cam.x), ay = Math.floor((hm.sy - S.h / 2) / cam.s + cam.y);
        if (force || !hm.last || hm.last.x !== ax || hm.last.y !== ay) { hm.raw.mm(ax, ay); hm.last = { x: ax, y: ay }; hm.lastAt = now; }
      };
      if (now - hm.lastAt >= rate) sendAim(false);
      // --- клавиши: только в своей вкладке, после переключения и реакции ---
      if (!focused) {
        if (hm.ejHeld && hm.raw.aet) { hm.raw.aet(); hm.ejHeld = false; } // ушёл из вкладки — W отпущен
        if (hm.keys && now - hm.keyWantAt > 900) hm.keys = 0; // момент упущен
        return;
      }
      if (now < hm.readyAt) return;
      const g2 = goalScreen(h, cam);
      const aimed = hm.settled || !hm.seg || now - hm.seg.t0 > hm.seg.T + 80 || (g2 && Math.hypot(g2.x - hm.sx, g2.y - hm.sy) < 60);
      if (hm.keys > 0 && now >= hm.nextKeyAt && aimed) {
        sendAim(true); hm.raw.sp(); hm.keys--;
        hm.nextKeyAt = now + Math.max(95, lognorm(150, 45)); // палец: ~0,1–0,2 с между пробелами
        if (now - hm.keyWantAt > 1600) hm.keys = 0;
      }
      const ejOn = now - hm.ejWantAt < 170;
      if (hm.raw.aes) {
        if (ejOn && !hm.ejHeld) { sendAim(true); hm.raw.aes(); hm.ejHeld = true; }
        else if (!ejOn && hm.ejHeld) { hm.raw.aet(); hm.ejHeld = false; }
      } else if (ejOn && now >= hm.nextEjAt) { // без авто-W — как зажатая клавиша: автоповтор ~30/с
        sendAim(true); hm.raw.ej(); hm.nextEjAt = now + (hm.ejHeld ? rnd(31, 38) : rnd(420, 520)); hm.ejHeld = true;
      } else if (!ejOn) hm.ejHeld = false;
    }
    let humanPumpT = null;
    function humanPump() {
      if (!HUMAN()) return;
      const now = performance.now();
      for (const h of helpers.values()) {
        if (h.hm && h.status !== 'alive') { h.hm.wasDead = true; continue; }
        if (!h.hm || !h.session) continue;
        if (h.hm.wasDead) { // только что нажал «Играть» в этой вкладке — камера и мышь уже на новом шаре
          h.hm.wasDead = false; h.hm.camFrozen = null; h.hm.cam = null; h.hm.zoom = null; h.hm.last = null; h.hm.seg = null;
          const S0 = scr(); h.hm.sx = S0.w / 2 + rnd(-60, 60); h.hm.sy = S0.h / 2 + rnd(-60, 60);
        }
        const focused = focus.id === h.id;
        if (focused && h.hm.focusedSince !== focus.since) { // только что перешёл во вкладку
          h.hm.focusedSince = focus.since; h.hm.focusAt = now; h.hm.readyAt = now + rnd(150, 300); h.hm.seg = null;
        }
        // фоновой вкладке нужен «руль»: куда логика хочет — далеко от точки, куда смотрит замерший курсор
        if (!focused && h.hm.goal && h.hm.last) {
          const e = Math.hypot(h.hm.goal.x - h.hm.last.x, h.hm.goal.y - h.hm.last.y);
          h.hm.err = e / 1500;
          if (e > 250) h.hm.steerAt = now;
        }
        humanStep(h, now, focused);
      }
    }
    humanPumpT = setInterval(humanPump, 1000 / 60);

    function destroyHelperSession(h) {
      claimedParts.forEach((hid, pid) => { if (hid === h.id) claimedParts.delete(pid); });
      if (!h.session) return;
      if (PD.activeSession === h.session) PD.selectSession(1);
      clearTimeout(h.respawnTimer);
      try { PD.destroySession(h.session); } catch {}
      PD.sessions.delete(h.id);
      try { PD.bridge.remove(h.session.stores); } catch {}
      h.canvas.remove();
      h.session = null;
    }

    function stopHelper(id) {
      const h = helpers.get(id);
      if (!h) return;
      releaseToken(h);
      destroyHelperSession(h);
      helpers.delete(id);
    }

    function reject(h, why) {
      h.status = 'rejected';
      h.note = why;
      h.rejectedAt = performance.now();
      h.authFailed = String(why || '').startsWith('ЛК:'); // неверный пароль сам не починится — не повторяем
      releaseToken(h);
      console.warn('[pdmb] помощник', h.index, 'отклонён:', why);
      destroyHelperSession(h);
    }

    /** Перезапустить одного помощника (после смены ника/ЛК). */
    function restartHelper(index) {
      stopHelper(HELPER_BASE_ID + index);
    }

    let lastStartAt = 0;
    function goSpectate(h) {
      const s = h.session; if (!s) return;
      h.parkedSpectAt = performance.now();
      h.status = 'parked'; h.mode = 'в наблюдении';
      try { s.ui.handleLoginRequest('spectate', { server: s.net.wsServer || PD.primary.net.wsServer }); } catch {}
    }
    /** «Остановить»: не отключаем окна — компаньоны отдают массу и садятся в наблюдение. */
    function parkHelpers() {
      cfg.parked = true; saveCfg();
      helpers.forEach((h) => { h.parkStart = 0; if (h.respawnTimer) { clearTimeout(h.respawnTimer); h.respawnTimer = null; } });
    }
    /** «Запустить» из наблюдения: сразу в игру тем же окном (без переподключения). */
    function unparkHelpers() {
      cfg.parked = false; saveCfg();
      helpers.forEach((h) => {
        h.parkStart = 0;
        const s = h.session;
        if (!s || !s.net.isOpen()) return;
        if (ownedCells(s.app).length) return;
        const id = helperIdentity(h);
        s.stores.connect.setState({ nickname: id.nickName, password: id.password });
        h.status = 'spawning'; h.mode = '';
        try { s.ui.handleLoginRequest('player', { server: s.net.wsServer, nickName: id.nickName, password: id.password, color: mainConn().color }); } catch {}
      });
    }
    function syncHelperCount() {
      if (!cfg.enabled) { [...helpers.keys()].forEach(stopHelper); return; }
      if (!PD.primary.net.wsServer) return;
      const limit = Math.max(0, Math.min(cfg.helpers, MAX_WINDOWS - (PD.sessions.has(2) ? 2 : 1)));
      const wanted = [];
      for (let i = 1; i <= SLOTS && wanted.length < limit; i++) if (cfg.slots[i - 1].on) wanted.push(i);
      [...helpers.values()].filter((h) => !wanted.includes(h.index)).forEach((h) => stopHelper(h.id));
      // отклонённых (кроме неверного пароля ЛК) пробуем снова раз в autoRetryMs
      if (cfg.autoRetryMs > 0) {
        const now = performance.now();
        for (const h of helpers.values()) {
          if (h.status === 'rejected' && !h.session && !h.authFailed && now - h.rejectedAt > cfg.autoRetryMs) { stopHelper(h.id); break; }
        }
      }
      for (const i of wanted) {
        if (helpers.has(HELPER_BASE_ID + i)) continue;
        // Следующее окно — когда предыдущие подключились/отклонены и прошла пауза.
        const busy = [...helpers.values()].some((h) => h.session && !h.opened && !(h.joinAt && performance.now() < h.joinAt)); // ждущий своей очереди не мешает
        if (busy || performance.now() - lastStartAt < START_GAP_MS) break;
        startHelper(i);
        break;
      }
    }

    // ---------- мозг ----------
    // ---------- СЕЛФИД ----------
    // Как игрок на селфид-сервере: заспавнился — отошёл от людей — РАСПРОБЕЛИЛСЯ до лимита частей (64/16)
    // и W в середину своей кучи: каждая часть стреляет, соседние подбирают, масса растёт снежным комом
    // (120 → 60к за ~10 с). Клавиши жмёт один компаньон за раз (как вкладки): остальные ждут в стороне.
    // Набрал «копить до» — несёт к приниматору и вливает (W/пробелы, по очереди), оставляет «себе» — снова растёт.
    // Съели случайно — респаун и всё заново.
    function selfFeedTick(h, me, big, myMass, now, move, targets) {
      const net = h.session.net;
      const sf = h.sf || (h.sf = { phase: 'grow', lastW: 0, lastSplit: 0, retreatUntil: 0, partId: null, spot: null, t0: now });
      const ss = net.serverSettings || {};
      const PMAX = Number(ss.playerMaxCells) || (cfg.pieceMax === 64 ? 64 : 16);
      const minSplit = Math.max(20, Number(ss.playerMinMassSplit) || 35);
      const keep = Math.max(200, Number(cfg.sfKeep) || 10000), build = Math.max(keep * 2, Number(cfg.sfBuild) || 50000);
      const fmt = (m) => (m >= 1000 ? Math.round(m / 1000) + 'к' : Math.round(m));
      const cl = clusterOf(me);
      let cr = 0; for (const c of me) cr = Math.max(cr, dist(c, cl) + c.r);
      const open = targets.filter((c) => !isCapped(c));
      const oc = targets.length ? centerOf(targets) : null;
      let ownR = 0; if (oc) for (const c of targets) ownR = Math.max(ownR, dist(c, oc) + c.r);
      if (sf.phase === 'grow' && myMass >= build) { sf.phase = 'give'; sf.partId = null; releaseHands(h, now); }
      if (sf.phase === 'give' && myMass <= keep * 1.15) { sf.phase = 'grow'; sf.spot = null; releaseHands(h, now); }
      // опасность: чужой крупный рядом (кроме тех, кого кормим)
      const ownerSet = new Set([targetNickOf(h)]);
      let threat = null, td = Infinity;
      for (const [nick, cells] of world.byNick) {
        if (!nick || ownerSet.has(nick) || nick === norm(slotOf(h).nick || '')) continue;
        for (const c of cells) if (c.mass > big.mass * 1.25) { const d = dist(c, cl) - c.r - cr; if (d < td) { td = d; threat = c; } }
      }

      if (sf.phase === 'grow') {
        // место роста: подальше от приниматора (чтобы не съел) и от крупных чужих
        const away = (p, from, R) => { const d = dist(p, from) || 1; return { x: from.x + (p.x - from.x) / d * R, y: from.y + (p.y - from.y) / d * R }; };
        const needR = (oc ? ownR : 0) + cr + 900;
        if (oc && dist(cl, oc) < needR) { move(away(cl, oc, needR + 400)); h.mode = `селфид: отходит от тебя, чтобы расти (${fmt(myMass)})`; return; }
        if (threat && td < 700) { move(away(cl, threat, dist(cl, threat) + 1200)); h.mode = `селфид: уходит от крупного (${fmt(myMass)})`; return; }
        wantHands(h, now);
        if (!hasHands(h)) {
          const who = handsHolderIndex();
          move({ x: cl.x + (Math.random() - 0.5) * 20, y: cl.y + (Math.random() - 0.5) * 20 }); // стоит на месте, ждёт свою «вкладку»
          h.mode = `селфид: ждёт очереди${who ? ' (растёт П' + who + ')' : ''} · ${fmt(myMass)}`;
          return;
        }
        // курсор в середину своей кучи: части стягиваются, W летит в соседей и съедается своими
        move({ x: cl.x + (Math.random() - 0.5) * cr * 0.15, y: cl.y + (Math.random() - 0.5) * cr * 0.15 });
        if (now - sf.lastW >= cfg.sfEjectMs * rnd(0.85, 1.15)) { net.sendEject(); sf.lastW = now; }
        const canSplit = me.length < PMAX && me.some((c) => c.mass >= minSplit * 2);
        if (canSplit && now - sf.lastSplit >= cfg.sfSplitMs * rnd(0.85, 1.2)) { net.sendSplit(); sf.lastSplit = now; }
        h.mode = `селфид: растёт ${fmt(myMass)}/${fmt(build)} · ${me.length}/${PMAX} ч.`;
        return;
      }

      // ---- ВЛИВ в приниматора ----
      if (!open.length) { // все его части полные — копим дальше рядом
        move({ x: cl.x, y: cl.y });
        h.mode = targets.length ? `селфид: твои части в лимите — держит ${fmt(myMass)}` : `селфид: тебя не видно — держит ${fmt(myMass)}`;
        return;
      }
      let part = sf.partId && open.find((c) => c.id === sf.partId);
      if (!part) { part = nearest(open, cl); sf.partId = part.id; }
      const d = dist(cl, part) || 1, ux = (cl.x - part.x) / d, uy = (cl.y - part.y) / d;
      const edge = d - part.r - cr;
      const gap = Math.max(200, cfg.sfGap);
      const stand = { x: part.x + ux * (part.r + cr + gap), y: part.y + uy * (part.r + cr + gap) };
      const back = { x: part.x + ux * (part.r + cr + gap * 2.2), y: part.y + uy * (part.r + cr + gap * 2.2) };
      const aim = { x: part.x, y: part.y };
      if (edge > gap * 2.5 + 400) { move(stand); h.mode = `селфид: несёт ${fmt(myMass)} к тебе`; return; }
      if (edge < gap * 0.25) { move(back); h.mode = 'селфид: слишком близко — отходит'; return; }
      wantHands(h, now);
      if (!hasHands(h)) { move(stand); const who = handsHolderIndex(); h.mode = `селфид: у тебя — ждёт очереди${who ? ' (П' + who + ')' : ''}`; return; }
      if (now < sf.retreatUntil) { move(back); h.mode = `селфид: вливает (${fmt(myMass)} → до ${fmt(keep)})`; return; }
      // W в тебя: из каждой части летит шарик — при 64 частях это самый быстрый влив
      if (now - sf.lastW >= cfg.sfEjectMs * rnd(0.85, 1.15)) { move(aim); net.sendEject(); sf.lastW = now; }
      // пробел в тебя, если частей мало (крупные куски) — потом курсор назад, чтобы не заплыть самому
      if (me.length < PMAX && big.mass >= Math.max(minSplit * 2, 600) && now - sf.lastSplit >= cfg.sfSplitMs * 2 * rnd(0.9, 1.2) && myMass > keep * 1.3) {
        move(aim); net.sendSplit(); sf.lastSplit = now; sf.retreatUntil = now + Math.max(90, cfg.sfSplitMs * 0.6);
      } else move(aim);
      h.mode = `селфид: вливает в тебя (${fmt(myMass)} → до ${fmt(keep)})`;
    }

    // ---------- ФАРМ ----------
    // Плывёт по всей карте как игрок: курсор далеко впереди (полная скорость), поворачивает плавно,
    // идёт туда, где больше еды, а когда рядом пусто — к своей далёкой точке карты (у каждого компаньона своя).
    // Никого не боится: крупных только ОБХОДИТ, если они прямо на пути. Раз в 25–30 с — серия пробелов
    // (5, в режиме 64х — 6), чтобы собирать шире; через ~30 с части сливаются.
    // Набрал farmTo — плывёт к ближайшему игроку на карте (или к приниматорам) и отдаёт ПРОБЕЛАМИ (W не жмёт),
    // себе оставляет farmKeep, отплывает и фармит снова.
    function farmTargets(h) {
      if (cfg.farmGive === 'recv') { const l = recvList(); return new Set(l.length ? l : [pickNick(slotOf(h).target, cfg.defaultTarget)]); }
      return null; // все
    }
    function pickFarmTarget(h, cl, now, fr, minPart) {
      const only = farmTargets(h);
      const ours = new Set(cfg.slots.map((sl) => norm(sl.nick || '')).filter(Boolean));
      let best = null, bd = Infinity, cur = null;
      for (const [nick, cells] of world.byNick) {
        if (!nick || ours.has(nick)) continue;
        if (only && !only.has(nick)) continue;
        if (!only && cells.some((c) => { try { return typeof window.__pdcIsClanHelper === 'function' && window.__pdcIsClanHelper(c.pid); } catch { return false; } })) continue; // компаньонов клана не кормим
        // кормим пробелом: часть должна быть крупнее нашей половинки (иначе наша половинка съест его), и не в лимите
        const open = cells.filter((c) => !isCapped(c) && c.mass >= minPart);
        if (!open.length) continue;
        let d = Infinity; for (const c of open) d = Math.min(d, dist(c, cl) - c.r);
        if (nick === fr.tgt) cur = { nick, cells: open, d };
        if (d < bd) { bd = d; best = { nick, cells: open, d }; }
      }
      if (cur && (now - fr.tgtAt < 4000 || cur.d <= bd * 1.3 + 600)) return cur;
      if (best && best.nick !== fr.tgt) { fr.tgt = best.nick; fr.tgtAt = now; }
      return best;
    }
    function farmRoamTick(h, me, big, myMass, now, rawMove, noGive, strict) {
      const net = h.session.net;
      const fr = h.fr || (h.fr = { phase: 'eat', ang: Math.random() * Math.PI * 2, want: null, wantAt: 0, t: now, giveAt: 0, tgt: null, tgtAt: 0, extra: 0, nextSplit: now + rnd(6000, 12000), burst: 0, burstAt: 0, seq: 0, seqAt: 0, seqAim: null, retreatUntil: 0, tries: 0, roam: null, roamAt: 0 });
      const PMAX = cfg.pieceMax === 64 ? 64 : 16;
      const goal = noGive ? Infinity : Math.max(1000, Number(cfg.farmTo) || 6000) + fr.extra;
      const keep = Math.max(300, Math.min(5000, Number(cfg.farmKeep) || 700));
      const cl = clusterOf(me);
      const dt = Math.min(0.25, Math.max(0.01, (now - fr.t) / 1000)); fr.t = now;
      const fmt = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.0', '') + 'к' : Math.round(m));
      const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
      const steer = (desired, rate) => { const d = wrap(desired - fr.ang); const mx = rate * dt; fr.ang = wrap(fr.ang + Math.max(-mx, Math.min(mx, d))); };
      const FAR = 6000; // курсор далеко впереди — всегда полная скорость
      const go = () => rawMove({ x: cl.x + Math.cos(fr.ang) * FAR, y: cl.y + Math.sin(fr.ang) * FAR });

      if (fr.phase === 'eat' && myMass >= goal) { fr.phase = 'give'; fr.giveAt = now; fr.tries = 0; }
      if (fr.phase === 'give' && myMass <= keep * 1.7 && !fr.seq && now >= fr.retreatUntil) { fr.phase = 'eat'; fr.extra = 0; }

      // --- идёт серия пробелов (отдача или фарм) ---
      if (fr.seq > 0) {
        // курсор чуть впереди себя В СТОРОНУ получателя: пробел летит в него, а остаток почти стоит и не заплывает
        const ga = Math.atan2(fr.seqAim.y - big.y, fr.seqAim.x - big.x);
        const nose = { x: big.x + Math.cos(ga) * 30, y: big.y + Math.sin(ga) * 30 };
        const finish = () => { fr.seq = 0; fr.phase = 'eat'; fr.extra = 0; fr.retreatUntil = now + 1100; fr.ang = wrap(ga + Math.PI); fr.want = fr.ang; fr.wantAt = now; go(); };
        if (fr.seqAt && myMass <= keep * 1.3) finish(); // себе осталось сколько надо — хватит
        else if (now - fr.seqAt >= 75) {
          rawMove(nose); net.sendSplit(); fr.seq--; fr.seqAt = now;
          if (fr.seq === 0) { fr.seq = 1; fr.seqAt = now; fr.last = true; }
        } else if (fr.last) { fr.last = false; finish(); }
        else rawMove(nose);
        h.mode = `фарм: отдаёт пробелами ${fr.tgt || ''} (${fmt(myMass)})`;
        return;
      }
      if (now < fr.retreatUntil) { go(); h.mode = `фарм: отдал — отплывает (${fmt(myMass)})`; return; } // курсор от него: свои остатки не заплывают
      if (fr.burst > 0) {
        if (now - fr.burstAt >= (speedP().farmGap || 95)) { go(); net.sendSplit(); fr.burst--; fr.burstAt = now; if (fr.burst <= 0) releaseHands(h, now); } else go();
        h.mode = `фарм: пробелы для сбора (${me.length} част.)`;
        return;
      }

      // кто опасен: чужие крупнее нашей главной клетки (свои крупные тоже съедят — их тоже обходим)
      // игроков НЕ обходим и не уворачиваемся: плывём спокойно и прямо (съедят — значит отдали массу)
      const danger = [];
      const B = net.border || PD.primary.net.border;
      const inset = cl.r * 0.5 + 60; // вдоль стены плыть можно (там больше всего еды) — нельзя только упираться в неё
      const outside = (x, y) => !!B && B.width > 0 && (x < B.left + inset || x > B.left + B.width - inset || y < B.top + inset || y > B.top + B.height - inset);
      fr.pos = { x: cl.x, y: cl.y, at: now };
      // другие мои компаньоны рядом — к ним не поворачиваем (не лезем друг на друга)
      const nearOthers = [];
      const AV = strict ? 2200 : 1300; // EXP: держимся от игроков гораздо дальше — они стоят на кормушках
      for (const e of world.others) { if (fr.phase === 'give' && e.nick === fr.tgt) continue; if (dist(e, cl) - e.r - cl.r < AV) nearOthers.push(e); }
      if (strict) for (const f of world.feeders.values()) if (dist(f, cl) - f.r - cl.r < AV) nearOthers.push({ ...f, nick: '', pid: 'feeder:' + f.id });
      const mates = [];
      for (const o of helpers.values()) { if (o === h || !o.fr || !o.fr.pos || now - o.fr.pos.at > 1500) continue; const dd = dist(o.fr.pos, cl); if (dd < 1800) mates.push({ a: Math.atan2(o.fr.pos.y - cl.y, o.fr.pos.x - cl.x), d: dd }); }
      // штраф направления: край карты; крупный ПРЯМО на пути (коридор) — обходим, а не убегаем; вирус на пути
      const penalty = (a) => {
        let p = 0;
        const ax = Math.cos(a), ay = Math.sin(a);
        if (outside(cl.x + ax * 350, cl.y + ay * 350)) p += 1e4;
        for (const m of mates) { const c = Math.cos(wrap(m.a - a)); if (c > 0) p += c * 7 * (1 - m.d / 1800); }
        // чужие боты, компаньоны клана, игроки прямо на пути — заранее мягко меняем курс (без рывков)
        for (const e of nearOthers) {
          const vx = e.x - cl.x, vy = e.y - cl.y, al = vx * ax + vy * ay;
          if (al < 0 || al > 1200 + e.r) continue;
          if (strict) { if (al > AV + e.r) continue; if (Math.abs(vx * ay - vy * ax) < e.r + cl.r + 600) p += 25 * (1 - al / (AV + 100 + e.r)); }
          else if (Math.abs(vx * ay - vy * ax) < e.r + cl.r + 160) p += 4.5 * (1 - al / (1300 + e.r));
        }
        for (const d of danger) {
          const vx = d.e.x - cl.x, vy = d.e.y - cl.y, al = vx * ax + vy * ay;
          if (al < -d.e.r || al > 1000 + d.e.r) continue;
          const perp = Math.abs(vx * ay - vy * ax);
          if (perp < d.e.r + cl.r + 150) p += 30 * (1 - Math.max(0, d.g) / 1100); // свой или чужой — съест одинаково
        }
        if (big.mass > 140) for (const v of viruses().values()) {
          const vx = v.x - cl.x, vy = v.y - cl.y, al = vx * ax + vy * ay;
          if (al > 0 && al < 700 + cl.r && Math.abs(vx * ay - vy * ax) < v.r + big.r + 40) p += 12;
        }
        return p;
      };
      // вплотную к крупному и плывём на него — уходим вбок (обход), не разворачиваемся
      const close = danger.find((d) => d.g < 170 && Math.cos(wrap(d.a - fr.ang)) > 0.2);
      const dodge = () => { const l = wrap(close.a + Math.PI / 2 + 0.35), r = wrap(close.a - Math.PI / 2 - 0.35); fr.ang = Math.abs(wrap(l - fr.ang)) < Math.abs(wrap(r - fr.ang)) ? l : r; fr.want = fr.ang; fr.wantAt = now; };

      // --- ОТДАТЬ ПРОБЕЛАМИ ---
      let giveNote = '';
      if (fr.phase === 'give' && me.length > 4) giveNote = `ждёт слияния, чтобы отдать (${me.length} част.)`; // по частям не отдаём — фармит, пока не сольются
      else if (fr.phase === 'give') {
        const t = pickFarmTarget(h, cl, now, fr, myMass * 0.7);
        if (t) {
          const part = nearest(t.cells, cl);
          const d = dist(cl, part) || 1, edge = d - part.r - cl.r;
          const toA = Math.atan2(part.y - cl.y, part.x - cl.x);
          const reach = 260;
          if (edge > reach) {
            // плывём к нему (частей много — по пути сольются)
            if (close) dodge();
            else { let best = toA, bs = Infinity; for (let k = -4; k <= 4; k++) { const a = toA + k * 0.3; const sc = penalty(a) + Math.abs(k) * 1.5; if (sc < bs) { bs = sc; best = a; } } steer(best, 3.2); }
            if (edge < 60) { fr.ang = wrap(toA + Math.PI); }
            go();
            h.mode = `фарм: несёт ${fmt(myMass)} → ${t.nick}` + (window.__pdmbDbg ? ` e${Math.round(edge)} p${Math.round(part.mass)} ${me.length}ч` : '');
            if (now - fr.giveAt > 45000) { fr.phase = 'eat'; fr.extra += 1500; }
            return;
          }
          if (edge < 70) { fr.ang = wrap(toA + Math.PI); go(); h.mode = `фарм: слишком близко к ${t.nick} — отходит`; return; }
          // сколько раз пробелить, чтобы себе осталось ~keep: каждый пробел отдаёт половину
          let k = Math.max(1, Math.min(3, Math.ceil(Math.log2(myMass / keep))));
          while (k > 1 && me.length * 2 ** k > PMAX) k--;
          if (++fr.tries > 4) { fr.phase = 'eat'; fr.extra += 1000; return; }
          fr.seq = k; fr.seqAt = 0; fr.seqAim = { x: part.x, y: part.y };
          fr.last = false;
          rawMove({ x: big.x + Math.cos(toA) * 30, y: big.y + Math.sin(toA) * 30 });
          h.mode = `фарм: отдаёт пробелами ${t.nick} (${fmt(myMass)})`;
          return;
        }
        else {
          giveNote = 'некому отдать (нужен игрок крупнее) — копит';
          if (now - fr.giveAt > 4000) { fr.phase = 'eat'; fr.extra += 1500; }
        }
      }

      // --- серия пробелов раз в 25–30 с: шире захват еды ---
      const nSplit = strict ? 0 : PMAX === 64 ? 6 : Math.max(0, Math.min(6, Number(cfg.farmSplitN) || 0)); // EXP — одним шаром, чтобы никого не задеть
      if (fr.phase === 'eat' && nSplit && now >= fr.nextSplit) {
        if (danger.some((d) => d.g < 700) || myMass < 300 || me.length >= PMAX) fr.nextSplit = now + 3000;
        else {
          wantHands(h, now); // серия пробелов — по одному компаньону за раз, как вкладки
          if (hasHands(h)) { fr.burst = nSplit; fr.burstAt = 0; fr.nextSplit = now + rnd(Number(cfg.farmSplitEvery) || 10000, (Number(cfg.farmSplitEvery) || 10000) + 4000); go(); return; }
        }
      }

      // --- ЕДА: куда больше еды + к своей далёкой точке карты, с поправкой на поворот, край, крупных, вирусы ---
      // задел игрока (своего, чужого, бота) — живо сворачиваем вбок, а не лезем сквозь него
      if (!(fr.phase === 'give' && fr.seq)) {
        let bump = null;
        if (strict) { // EXP: кто-то ближе 700 — уходим прочь от всех соседей сразу (сумма отталкиваний), до касания
          let rx = 0, ry = 0, worst = Infinity;
          for (const e of nearOthers) {
            const d0 = dist(e, cl) - e.r - cl.r;
            if (d0 >= 700) continue;
            const wgt = (700 - Math.max(0, d0)) / 700, a = Math.atan2(cl.y - e.y, cl.x - e.x);
            rx += Math.cos(a) * wgt; ry += Math.sin(a) * wgt; worst = Math.min(worst, d0);
          }
          if (worst < 700) {
            let away = Math.atan2(ry, rx);
            if (outside(cl.x + Math.cos(away) * 400, cl.y + Math.sin(away) * 400)) { const l = wrap(away + 0.9), r = wrap(away - 0.9); away = !outside(cl.x + Math.cos(l) * 400, cl.y + Math.sin(l) * 400) ? l : r; }
            steer(away, worst < 300 ? 12 : 7); fr.want = fr.ang; fr.wantAt = now; go();
            h.mode = `фарм: игрок рядом — обходит (${fmt(myMass)})`;
            return;
          }
        }
        const bumpD = strict ? 350 : 45; // EXP: сворачиваем ещё до касания
        for (const c of me) { for (const e of nearOthers) { if (dist(c, e) - c.r - e.r < bumpD) { bump = e; break; } } if (bump) break; }
        if (bump && !(now < fr.bumpUntil)) {
          const a = Math.atan2(cl.y - bump.y, cl.x - bump.x);
          const l = wrap(a + 0.9), r = wrap(a - 0.9);
          fr.bumpAng = Math.abs(wrap(l - fr.ang)) < Math.abs(wrap(r - fr.ang)) ? l : r;
          fr.bumpUntil = now + 700; fr.want = fr.bumpAng; fr.wantAt = now;
        }
        if (now < fr.bumpUntil) { steer(fr.bumpAng, 7); go(); h.mode = strict ? `фарм: игрок рядом — обходит (${fmt(myMass)})` : `фарм: задел игрока — сворачивает (${fmt(myMass)})`; return; }
      }
      // ---- куда плыть: карта 4×4 участка, компаньон сам выбирает ----
      //  «участок» — на своём участке хорошо идёт масса и никого нет: остаётся и плавает по его краям
      //             (у стены — вдоль стены и по углам);
      //  «простор»  — на участке чужие боты / компаньоны клана / свои или масса не идёт: плывёт на самый
      //             свободный участок, где лучше еда (стенки и углы ценнее). Двое моих на одном участке не бывают.
      if (B && B.width > 0) {
        const G = 4;
        const zxy = (x, y) => [Math.max(0, Math.min(G - 1, Math.floor((x - B.left) / B.width * G))), Math.max(0, Math.min(G - 1, Math.floor((y - B.top) / B.height * G)))];
        const zid = (x, y) => { const [a2, b2] = zxy(x, y); return b2 * G + a2; };
        const zc = (z) => ({ x: B.left + ((z % G) + 0.5) * B.width / G, y: B.top + (Math.floor(z / G) + 0.5) * B.height / G });
        const edgeBonus = (z) => { const zx = z % G, zy = Math.floor(z / G); const e = (zx === 0 || zx === G - 1 ? 1 : 0) + (zy === 0 || zy === G - 1 ? 1 : 0); return e === 2 ? 0.9 : e === 1 ? 0.55 : 0; };
        const Z = farmZones;
        if (!Z.gain) Z.gain = new Array(G * G).fill(1);
        // кто где: чужие клетки (боты, компаньоны клана, игроки) по участкам — по одному на игрока
        if (Z.at !== world.at) {
          Z.at = world.at; Z.occ = new Array(G * G).fill(0);
          const seen = new Set();
          for (const e of world.others) { const k = (e.pid || e.nick) + ':' + zid(e.x, e.y); if (seen.has(k)) continue; seen.add(k); Z.occ[zid(e.x, e.y)] += e.mass > big.mass * 4 ? 2 : 1; }
        }
        const mateZones = new Set([...helpers.values()].filter((o) => o !== h && o.fr && o.fr.zone != null && o.status === 'alive').map((o) => o.fr.zone));
        // синхрон с кланом: у каждого компаньона всех игроков с клиентом свой «домашний» участок (клиент раздаёт
        // их одинаково у всех); чужие домашние участки не занимаем, свободные — можно
        let cz = null; try { cz = typeof window.__pdcFarmZones === 'function' ? window.__pdcFarmZones() : null; } catch {}
        const homeZ = cz && cz.home.has(h.index) ? cz.home.get(h.index) : null;
        const clanTaken = cz ? cz.taken : new Set();
        for (const z of clanTaken) if (z !== homeZ) mateZones.add(z);
        if (homeZ != null && fr.home !== homeZ) { fr.home = homeZ; if (fr.zone !== homeZ) { fr.zone = homeZ; fr.zoneSince = now; fr.pi = null; fr.style = 'open'; } }
        const here = zid(cl.x, cl.y);
        // сколько массы набрал на участке (учимся, где еда)
        if (fr.phase === 'eat' && fr.zone === here) {
          if (fr.zm0 == null || fr.zmZone !== here) { fr.zm0 = myMass; fr.zmAt = now; fr.zmZone = here; }
          else if (now - fr.zmAt > 8000) { const rate = Math.max(0, myMass - fr.zm0) / ((now - fr.zmAt) / 1000); Z.gain[here] = Z.gain[here] * 0.6 + Math.min(5, rate / 25) * 0.4; fr.zm0 = myMass; fr.zmAt = now; fr.rate = rate; }
        } else fr.zm0 = null;
        if (!fr.decAt || now - fr.decAt > 3000) {
          fr.decAt = now;
          const occHere = fr.zone != null ? Z.occ[fr.zone] * (fr.zone === homeZ ? 0.5 : 1) + (mateZones.has(fr.zone) ? 3 : 0) : 99; // свой домашний участок держим крепче
          const stale = fr.zone != null && fr.zone === here && now - (fr.zoneSince || now) > 25000 && (fr.rate || 0) < 15;
          const tooLong = fr.style === 'stay' && now - (fr.zoneSince || now) > 150000;
          if (fr.zone == null || occHere >= 1 || stale || tooLong) {
            let best = null, bs = -Infinity;
            const diag = Math.hypot(B.width, B.height);
            for (let z = 0; z < G * G; z++) {
              if (mateZones.has(z)) continue;
              let near = 0; for (const mz of mateZones) if (Math.abs((mz % G) - (z % G)) <= 1 && Math.abs(Math.floor(mz / G) - Math.floor(z / G)) <= 1) near++;
              const sc = Z.gain[z] * 1.6 + edgeBonus(z) + (z === homeZ ? 1.2 : 0) - Z.occ[z] * 1.5 - near * 0.6 - dist(zc(z), cl) / diag * 1.4 - (z === fr.zone && (stale || tooLong) ? 2 : 0) + Math.random() * 0.25;
              if (sc > bs) { bs = sc; best = z; }
            }
            if (best != null && best !== fr.zone) { fr.zone = best; fr.zoneSince = now; fr.pi = null; fr.style = 'open'; }
            else if (best != null) fr.zoneSince = now;
          } else if (fr.zone === here && (fr.rate || 0) >= 15) fr.style = 'stay';
        }
        if (fr.zone == null) fr.zone = here;
        // внутри участка — обход по его краям по часовой (край у стены — прямо вдоль стены, углы карты тоже)
        const zx = fr.zone % G, zy = Math.floor(fr.zone / G);
        const ins = Math.max(250, big.r + 150);
        const x0 = B.left + zx * B.width / G, x1 = x0 + B.width / G, y0 = B.top + zy * B.height / G, y1 = y0 + B.height / G;
        const ix0 = zx === 0 ? B.left + ins : x0 + B.width / G * 0.15, ix1 = zx === G - 1 ? B.left + B.width - ins : x1 - B.width / G * 0.15;
        const iy0 = zy === 0 ? B.top + ins : y0 + B.height / G * 0.15, iy1 = zy === G - 1 ? B.top + B.height - ins : y1 - B.height / G * 0.15;
        const PTS = [{ x: ix0, y: iy0 }, { x: (ix0 + ix1) / 2, y: iy0 }, { x: ix1, y: iy0 }, { x: ix1, y: (iy0 + iy1) / 2 }, { x: ix1, y: iy1 }, { x: (ix0 + ix1) / 2, y: iy1 }, { x: ix0, y: iy1 }, { x: ix0, y: (iy0 + iy1) / 2 }];
        if (here !== fr.zone) { fr.roam = zc(fr.zone); fr.pi = null; } // ещё плывём к участку
        else {
          if (fr.pi == null) { let bi = 0, bd = Infinity; PTS.forEach((q, i) => { const dd = dist(q, cl); if (dd < bd) { bd = dd; bi = i; } }); fr.pi = (bi + 1) % 8; }
          const q = PTS[fr.pi];
          if (dist(cl, q) < Math.max(600, big.r + 450)) fr.pi = (fr.pi + 1) % 8;
          fr.roam = PTS[fr.pi];
        }
        fr.roamAt = now;
        fr.zoneLabel = `${'ABCD'[zx]}${zy + 1}`; fr.zoneHere = here === fr.zone;
      }
      const N = 24;
      if (close) dodge();
      else if (!fr.want || now - fr.wantAt > 250) {
        const score = new Float64Array(N);
        const R = 3000 + cl.r;
        const crowd0 = []; for (const e of world.others) if (dist(e, cl) < R + e.r + 500) crowd0.push(e);
        for (const f of world.food) {
          const dx = f.x - cl.x, dy = f.y - cl.y, d = Math.hypot(dx, dy);
          if (d > R || d < 1) continue;
          if (crowd0.length && crowd0.some((e) => Math.hypot(f.x - e.x, f.y - e.y) < e.r + cl.r + 220)) continue;
          const w = (1 + (f.r || 10) / 15) / (1 + d / 450);
          const k = Math.round(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * N) % N;
          score[k] += w; score[(k + 1) % N] += w * 0.5; score[(k + N - 1) % N] += w * 0.5;
        }
        // самое густое скопление еды рядом (клетки 450×450): плывём прямо в него, а к точке участка тянет,
        // только когда вокруг пусто
        const G2 = 450, cells2 = new Map();
        const crowd = []; for (const e of world.others) if (dist(e, cl) < R + e.r + 500) crowd.push(e);
        const nearCrowd = (f) => { for (const e of crowd) if (Math.hypot(f.x - e.x, f.y - e.y) < e.r + cl.r + 220) return true; return false; };
        for (const f of world.food) {
          const dx = f.x - cl.x, dy = f.y - cl.y;
          if (dx * dx + dy * dy > R * R) continue;
          if (crowd.length && nearCrowd(f)) continue; // еда у чужих — не наша: полезем — заденем
          const key = Math.floor(f.x / G2) + ':' + Math.floor(f.y / G2);
          const e = cells2.get(key) || { n: 0, x: 0, y: 0 };
          const wf = 1 + (f.r || 10) / 15;
          e.n += wf; e.x += f.x * wf; e.y += f.y * wf; cells2.set(key, e);
        }
        let blob = null, bv = 0;
        for (const e of cells2.values()) {
          const x = e.x / e.n, y = e.y / e.n, d = Math.hypot(x - cl.x, y - cl.y);
          const a = Math.atan2(y - cl.y, x - cl.x);
          const v = e.n / (1 + d / 900) * (0.75 + 0.25 * Math.cos(wrap(a - fr.ang)));
          if (v > bv && d > cl.r * 0.6) { bv = v; blob = { a, n: e.n, d }; }
        }
        if (blob && fr.blobA != null && Math.abs(wrap(blob.a - fr.blobA)) > 0.5 && bv < (fr.blobV || 0) * 1.25) blob = null; // не мечемся между кучками
        if (blob) { fr.blobA = blob.a; fr.blobV = bv; } else { fr.blobA = null; fr.blobV = 0; }
        const blobW = blob ? Math.min(1, bv / 6) : 0;
        const roamA = fr.roam ? Math.atan2(fr.roam.y - cl.y, fr.roam.x - cl.x) : null;
        const val = (k) => {
          const a = (k / N) * Math.PI * 2;
          const turn = Math.cos(wrap(a - fr.ang)); // вперёд — лучше, разворот — хуже
          return score[k] * (0.6 + 0.4 * turn) + turn * 0.8
            + (blob ? 7 * blobW * Math.max(0, Math.cos(wrap(a - blob.a))) ** 2 : 0)
            + (roamA == null ? 0 : 3.5 * (1 - 0.75 * blobW) * Math.max(0, Math.cos(wrap(a - roamA)))) - penalty(a);
        };
        let bk = 0, bs = -Infinity;
        for (let k = 0; k < N; k++) { const v = val(k); if (v > bs) { bs = v; bk = k; } }
        let best = (bk / N) * Math.PI * 2;
        if (fr.want != null) { // держим прежнее направление, если новое почти не лучше (без метаний)
          const k0 = Math.round(((fr.want + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * N) % N;
          if (val(k0) > bs - 0.6 - Math.abs(bs) * 0.12) best = fr.want;
        }
        // у самого края / за краем все направления «плохие» — просто к центру карты
        if (B && B.width > 0 && bs < -5000) best = Math.atan2(B.top + B.height / 2 - cl.y, B.left + B.width / 2 - cl.x);
        fr.want = best; fr.wantAt = now;
      }
      if (!close) steer(fr.want, danger.some((d) => d.g < 400) ? 4.5 : 2.6);
      go();
      const zl = fr.zoneLabel ? (fr.zoneHere ? ` · участок ${fr.zoneLabel}` : ` · простор → ${fr.zoneLabel}`) : '';
      h.mode = giveNote ? `фарм: ${giveNote} ${fmt(myMass)}` : fr.phase === 'give' ? `фарм: ждёт слияния, чтобы отдать (${me.length} част.)` : `фарм: собирает еду ${fmt(myMass)}/${fmt(goal)}${zl}`;
    }

    // ---------- EXP (Hardcore EXP): раскормить кормушку («пиццу») и кормить её W ----------
    // 1) каждый компаньон берёт свою кормушку (ближайшую свободную); не видно ни одной — плывёт по карте, ищет;
    // 2) раскорм: копит немного массы (ест еду у кормушки) и пробелит в неё МАЛЕНЬКИМИ кусками — кусок
    //    заметно меньше кормушки, а сам компаньон её не касается (иначе съест/уничтожит). Если масса кормушки
    //    от пробелов не растёт — переходит на W;
    // 3) кормушка ≥ expTarget — собирается в 1 шар, встаёт СВЕРХУ кормушки и жмёт в неё авто-W;
    //    масса кончилась — подъедает еду рядом (её выплёвывает кормушка) и продолжает.
    function pickFeeder(h, cl) {
      const taken = new Set([...helpers.values()].filter((x) => x !== h && x.status === 'alive' && x.expF != null).map((x) => x.expF));
      let best = null, bd = Infinity;
      for (const f of feederMem.values()) {
        if (taken.has(f.id)) continue;
        const d = dist(f, cl);
        if (d < bd) { bd = d; best = f; }
      }
      return best;
    }
    function expTick(h, me, big, myMass, now, rawMove) {
      const net = h.session.net;
      const ex = h.ex || (h.ex = { phase: 'grow', lastW: 0, lastSplit: 0, retreatUntil: 0, splits: 0, massAt: 0, mass0: 0, method: {} });
      const cl = clusterOf(me);
      const TARGET = Math.max(500, Number(cfg.expTarget) || 5400);
      const keep = Math.max(20, Number(cfg.expKeep) || 60);
      const fmt = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.0', '') + 'к' : Math.round(m));
      let f = h.expF != null ? feederMem.get(h.expF) : null;
      if (!f) { f = pickFeeder(h, cl); h.expF = f ? f.id : null; ex.phase = 'grow'; ex.splits = 0; }
      if (!f) { farmRoamTick(h, me, big, myMass, now, rawMove, true); h.mode = `EXP: ищет кормушку (${fmt(myMass)})`; return; }
      const fm = f.mass;
      const d = dist(cl, f) || 1, edge = d - f.r - cl.r;
      const ux = (f.x - cl.x) / d, uy = (f.y - cl.y) / d;
      const nose = (k) => ({ x: big.x + ux * k, y: big.y + uy * k }); // курсор чуть впереди себя в её сторону
      const away = () => rawMove({ x: cl.x - ux * 3000, y: cl.y - uy * 3000 });
      const wrapA = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
      // плыть к точке, не пересекая кормушку: путь через неё — идём по дуге вокруг
      const safeMove = (p) => {
        const R0 = f.r + big.r + 50;
        const ax = big.x - f.x, ay = big.y - f.y, bx = p.x - f.x, by = p.y - f.y;
        const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2));
        if (Math.hypot(ax + dx * t, ay + dy * t) >= R0) { rawMove(p); return; }
        const a0 = Math.atan2(ay, ax), da = wrapA(Math.atan2(by, bx) - a0);
        const a = a0 + Math.sign(da || 1) * Math.min(Math.abs(da), 0.9);
        rawMove({ x: f.x + Math.cos(a) * (R0 + 90), y: f.y + Math.sin(a) * (R0 + 90) });
      };
      // никогда не касаемся кормушки, если мы её не меньше (съедим): держим зазор
      const tooBig = big.mass > fm * 0.8;
      if (edge < (tooBig ? 80 : 25)) { away(); h.mode = `EXP: отходит от кормушки (${fmt(fm)})`; return; }
      if (now < ex.retreatUntil) { rawMove({ x: f.x - ux * (f.r + big.r + 260), y: f.y - uy * (f.r + big.r + 260) }); h.mode = `EXP: пробелил в кормушку — отходит (${fmt(fm)}/${fmt(TARGET)})`; return; }
      if (ex.phase === 'grow' && fm >= TARGET * 0.97) ex.phase = 'hold';
      if (ex.phase === 'hold' && fm < TARGET * 0.6) ex.phase = 'grow';
      // еда рядом с кормушкой (её кормушка и выплёвывает)
      const foodNear = (rad) => { let best = null, bd = Infinity; for (const x of world.food) { const dd = dist(x, f); if (dd > rad || dd < f.r + big.r + 50) continue; /* вплотную к кормушке не лезем */ const dc = dist(x, cl); if (dc < bd) { bd = dc; best = x; } } return best; };
      const eatNear = (label) => {
        const fd = foodNear(f.r + 2500);
        if (fd) { safeMove(fd); h.mode = `EXP: ${label} — ест у кормушки (${fmt(myMass)})`; return true; }
        return false;
      };

      if (ex.phase === 'grow') {
        const method = ex.method[f.id] || 'split';
        // хватает ли массы на кусок: половина должна быть заметно меньше кормушки, а себе остаётся keep
        const canSplit = me.length < 16 && myMass >= keep * 2 && big.mass >= 72 && big.mass / 2 < fm * 0.7;
        if (method === 'split' && !canSplit) {
          if (big.mass / 2 >= fm * 0.7) ex.method[f.id] = 'w'; // сами слишком крупные — кормим W, пробел её съест
          else if (!eatNear('копит массу на пробел')) { farmRoamTick(h, me, big, myMass, now, rawMove, true); h.mode = `EXP: копит массу на пробел (${fmt(myMass)}) · кормушка ${fmt(fm)}`; }
          return;
        }
        // подплываем к точке у её края со своей стороны (не в центр — иначе заплывём в неё)
        const stand = { x: f.x - ux * (f.r + big.r + 45), y: f.y - uy * (f.r + big.r + 45) };
        if (edge > (method === 'split' ? 75 : 130)) { rawMove(edge > 900 ? { x: f.x, y: f.y } : stand); h.mode = `EXP: плывёт к кормушке ${fmt(fm)}/${fmt(TARGET)}`; return; }
        if (method === 'split') {
          // проверка: через 1.5 с после пробела масса кормушки должна вырасти; 4 промаха подряд — кормим W
          if (ex.chk && now - ex.chk.at > 1500) { if (fm > ex.chk.m + 3) ex.fails = 0; else ex.fails = (ex.fails || 0) + 1; ex.chk = null; if (ex.fails >= 4) { ex.method[f.id] = 'w'; ex.fails = 0; return; } }
          if (now - ex.lastSplit > 650 && !ex.chk) {
            rawMove(nose(20)); net.sendSplit(); ex.lastSplit = now; ex.splits++;
            ex.chk = { m: fm, at: now };
            ex.retreatUntil = now + 380;
          } else rawMove(stand);
          h.mode = `EXP: раскармливает пробелами ${fmt(fm)}/${fmt(TARGET)}`;
          return;
        }
        // W-способ: стоим рядом и жмём W в неё
        if (myMass < keep + 20) { if (!eatNear('копит массу на W')) { farmRoamTick(h, me, big, myMass, now, rawMove, true); } return; }
        rawMove(nose(10));
        if (now - ex.lastW >= cfg.expWMs) { net.sendEject(); ex.lastW = now; }
        h.mode = `EXP: раскармливает W ${fmt(fm)}/${fmt(TARGET)}`;
        return;
      }

      // --- HOLD: 1 шаром сверху кормушки, авто-W в неё ---
      const spot = { x: f.x, y: f.y - (f.r + big.r + 60) };
      if (me.length > 1) { safeMove(spot); h.mode = `EXP: ждёт слияния в 1 шар (${me.length} част.) · кормушка ${fmt(fm)}`; return; }
      if (myMass < keep) { if (!eatNear('масса кончилась')) safeMove(spot); return; }
      if (dist(big, spot) > 140) { safeMove(spot); h.mode = `EXP: встаёт сверху кормушки (${fmt(fm)})`; return; }
      rawMove(nose(10));
      if (now - ex.lastW >= cfg.expWMs) { net.sendEject(); ex.lastW = now; }
      h.mode = `EXP: сверху кормушки, авто-W (${fmt(fm)}) · себе ${fmt(myMass)}`;
    }

    // заходят за тобой не залпом, а по одному с паузой 3–7 с (как живые люди)
    const joinQ = { srv: '', next: 0 };
    function joinWait(h, mainServer, now) {
      if (window.__pdcBait) { h.joinFor = mainServer; h.joinAt = now; return false; } // 🎣 байт: все заходят сразу
      if (joinQ.srv !== mainServer) { joinQ.srv = mainServer; joinQ.next = now; }
      if (h.joinFor !== mainServer) {
        h.joinFor = mainServer;
        const [a, b] = Array.isArray(cfg.joinGapMs) ? cfg.joinGapMs : [3000, 7000];
        joinQ.next = Math.max(joinQ.next, now) + rnd(a, b);
        h.joinAt = joinQ.next;
      }
      if (now >= h.joinAt) return false;
      h.status = 'connecting'; h.mode = `зайдёт через ${Math.ceil((h.joinAt - now) / 1000)} с`;
      return true;
    }
    function tickHelper(h) {
      const s = h.session;
      if (!s || !h.ready) return;
      const net = s.net, app = s.app, now = performance.now();
      const mainServer = PD.primary.net.wsServer;
      if (mainServer && h.server !== mainServer && !h.loggingIn) {
        if (h.server !== '' || !h.attempts) { if (joinWait(h, mainServer, now)) return; } // повтор после обрыва — без очереди
        // h.server пустой = первый вход или повтор (счётчик растёт); другой сервер = заново с 1
        h.attempts = (h.server ? 0 : h.attempts) + 1;
        h.opened = false; h.closes = 0; h.startedAt = now;
        loginHelper(h);
        return;
      }
      if (net.ws && net.ws !== h.ws) {
        h.ws = net.ws;
        net.ws.addEventListener('close', (e) => { h.closes++; h.lastClose = e.code + (e.reason ? ' ' + e.reason : ''); });
      }
      const open = net.isOpen && net.isOpen();
      if (open) { h.opened = true; h.closedAt = 0; h.closes = 0; if (h.status === 'alive') h.attempts = 0; }
      if (!open) {
        if (!h.server || h.loggingIn || h.status === 'rejected') return;
        if (h.retryAt) {
          if (now < h.retryAt) return;
          h.retryAt = 0; h.closes = 0; h.startedAt = now; h.status = 'connecting';
          h.server = ''; // tick заново вызовет loginHelper
          return;
        }
        const failed = h.closes > 0 || now - h.startedAt > ATTEMPT_TIMEOUT_MS;
        if (!failed) { if (h.opened) h.status = 'disconnected'; return; }
        h.opened = false;
        const why = h.lastClose ? 'код ' + h.lastClose : 'нет ответа';
        if (h.attempts >= MAX_ATTEMPTS) return reject(h, why);
        h.status = 'connecting';
        h.note = 'попытка ' + (h.attempts + 1) + ', ' + why;
        h.retryAt = now + RETRY_DELAY_MS;
        return;
      }
      h.note = '';

      const me = ownedCells(app);
      h.me = me; // для planGuards на следующем тике
      if (me.length === 0) {
        if (h.wasAlive) {
          h.wasAlive = false;
          h.status = 'dead';
          if (h.plan && claimedParts.get(h.plan.partId) === h.id) claimedParts.delete(h.plan.partId);
          h.explodeDone = false; h.plan = null; h.spawnMass = 0; h.giving = false; h.order = null; h.farm = null;
          h.fstate = 'start'; h.burstLeft = 0; h.hopWaitUntil = 0; h.hopFrom = null;
          h.task = null; h.forcedPlan = null; h.ctr = null; h.speed = null; h.shotProbe = null;
          h.feedPartId = null; h.nearSince = 0; h.badParts = null; h.sf = null;
          turns.forEach((t) => { if (t.holder === h.id) { t.holder = null; t.nextFreeAt = performance.now() + cfg.turnGapMs * speedP().turn; } });
          if (focus.id === h.id) { focus.id = null; focus.switchAt = 0; }
          h.wantHands = 0;
          if (cfg.parked) { goSpectate(h); return; } // остановлен: не респавнится, сидит в наблюдении
          if (cfg.autoRespawn && !h.respawnTimer) {
            h.respawnTimer = setTimeout(() => {
              h.respawnTimer = null;
              if (h.session && h.session.net.isOpen()) {
                const id = helperIdentity(h); // свой ник помощника или (если пусто) ник из игры
                h.session.stores.connect.setState({ nickname: id.nickName, password: id.password });
                h.session.net.loginPlayer(h.session.net.wsServer);
              }
            }, (() => {
              // спавн по одному: между нажатиями «играть» в разных вкладках — пауза на переключение
              const p = speedP(); const r = HUMAN() ? [450, 1100] : p.resp || [cfg.respawnMinMs, cfg.respawnMaxMs]; // человек: увидел смерть → «Играть»
              const t = performance.now(), at = Math.max(t + r[0] + Math.random() * Math.max(0, r[1] - r[0]), spawnQ.next);
              spawnQ.next = at + (p.spawnGap ? rnd(p.spawnGap[0], p.spawnGap[1]) : rnd(Math.max(150, p.sw[0] * 2), Math.max(300, p.sw[1] * 2)));
              return at - t;
            })());
          }
        } else if (cfg.parked) {
          if (net.isOpen() && h.status !== 'parked') goSpectate(h);
        } else if (h.status === 'connecting') {
          h.status = 'spawning';
        } else if (h.status === 'parked') {
          h.status = 'spawning'; // нажали «Запустить» — ждём спавна
        }
        return;
      }
      h.wasAlive = true;
      h.status = 'alive';
      if (s.active) { h.mode = 'вручную'; return; }
      if (h.manualUntil && now < h.manualUntil) return; // только что нажали E/Q — даём улететь в сторону курсора
      // под управлением игрока клана: сам ничего не делает — плывёт в его точку или стоит
      if (h.remote) {
        const c0 = centerOf(me);
        const pt = h.route && h.route[0];
        if (pt) { net.sendMouseMove(Math.floor(pt.x), Math.floor(pt.y)); if (dist(c0, pt) < 120) h.route.shift(); }
        else net.sendMouseMove(Math.floor(c0.x), Math.floor(c0.y));
        h.mode = `управляет «${h.remote.byNick}»` + (pt ? ' · плывёт' : ' · стоит');
        return;
      }

      let big = me[0];
      for (const c of me) if (c.r > big.r) big = c;
      const myMass = sumMass(me);
      if (!h.spawnMass) h.spawnMass = myMass;
      // где помощник и как быстро едет (командиру и точному уколу)
      const c0t = centerOf(me);
      if (h.ctr && h.ctrAt && now > h.ctrAt) { const sp = dist(c0t, h.ctr) / (now - h.ctrAt) * 1000; h.speed = (h.speed == null ? sp : h.speed * 0.6 + sp * 0.4); }
      h.ctr = c0t; h.ctrAt = now; h.mass = myMass;
      const rawMove = (p) => net.sendMouseMove(Math.floor(p.x), Math.floor(p.y));
      // не боимся игроков: не убегаем и не дёргаемся, а ОБХОДИМ крупных стороной и делаем своё дело
      const move = (p) => {
        if (p && cfg.avoid !== false && world.others.length) {
          const c0 = centerOf(me);
          if (dist(c0, p) > big.r * 1.2 + 150) p = avoidEnemies(h, c0, p, big);
        }
        rawMove(p);
      };
      const splitTo = (p) => { move(p); if (now - h.lastSplit >= cfg.splitIntervalMs) { h.lastSplit = now; net.sendSplit(); } };
      satNote(h, me, myMass, now);
      satEval(now);
      assignRecv(h, me, now);
      updateCapAlt(h, me, now);
      if (!recvList().length && (cfg.feedAll || (cfg.feedList && cfg.feedList.length))) pickAllTarget(h, me, now); else h.allTarget = null;
      const targets = targetCells(targetNickOf(h));

      // --- «Остановить»: отдать тебе всю массу до конца и уйти в наблюдение (не отключаясь) ---
      if (cfg.parked) {
        if (!h.parkStart) h.parkStart = now;
        const open = targets.filter((c) => !isCapped(c));
        const part = open.length ? nearest(open, clusterOf(me)) : null;
        if (part && now - h.parkStart < 15000) {
          const edge = dist(clusterOf(me), part) - part.r - clusterOf(me).r;
          rawMove(part);
          if (edge < cfg.splitDistance * 1.5 && now - (h.lastSplit || 0) >= 110 && me.length < 64) { h.lastSplit = now; net.sendSplit(); }
          h.mode = 'остановка: отдаёт всё тебе → в наблюдение';
          return;
        }
        // некуда отдать (тебя нет / всё в лимите) или долго — просто уходит в наблюдение
        if (now - (h.parkedSpectAt || 0) > 5000) goSpectate(h);
        h.mode = 'остановка: уходит в наблюдение';
        return;
      }

      // --- 0. ручной приказ ---
      if (h.order) {
        if (now > h.order.until) h.order = null;
        else {
          const p = h.order.kind === 'cursor' ? h.order : nearest(targets, big);
          if (p) {
            const reach = dist(big, p) - big.r - (p.r || 0);
            if (reach > cfg.splitDistance) { move(p); h.mode = 'приказ: лечу'; }
            else { splitTo(p); h.mode = 'приказ: делится'; }
            return;
          }
          h.order = null;
        }
      }

      // --- 0b. маршрут с карты: едет по точкам, на последней держит позицию и собирает еду ---
      if (h.route && h.route.length) {
        const ctr0 = (() => { let x = 0, y = 0, m = 0; for (const c of me) { x += c.x * c.mass; y += c.y * c.mass; m += c.mass; } return { x: x / m, y: y / m }; })();
        const pt = h.route[0];
        const arrive = Math.max(120, big.r * 0.6);
        if (h.route.length > 1 && dist(ctr0, pt) < arrive) { h.route.shift(); }
        const goal = h.route[0];
        if (h.route.length === 1 && dist(ctr0, goal) < arrive) {
          const food = foodNear(goal, 700);
          if (food) { move(food); h.mode = 'держит точку · ест'; }
          else { move(wobble(h, goal, 90)); h.mode = 'держит точку'; }
        } else {
          move(goal);
          h.mode = `по маршруту (${h.route.length})`;
        }
        return;
      }

      const role = cfg.recordMode ? 'feed' : slotOf(h).role; // режим рекорда: все кормят
      h.fleeing = false;

      // --- 1. враги: кормилец и фермер убегают (охранник — нет, у него своя работа) ---
      if (cfg.flee && role !== 'guard') {
        const danger = dangersFor(h, me);
        if (danger.length) {
          const c0 = centerOf(me);
          let vx = 0, vy = 0;
          for (const d of danger) {
            const dx = c0.x - d.e.x, dy = c0.y - d.e.y, len = Math.hypot(dx, dy) || 1;
            const wgt = d.ratio / Math.max(40, d.gap + 40);
            vx += (dx / len) * wgt; vy += (dy / len) * wgt;
          }
          // тянемся к ближайшему соклану, если он рядом и крупнее врага — там безопаснее
          // …но не в него самого: тянемся только пока далеко, и к его краю, а не к центру
          const mate = nearestFriend(h, c0, 2500, danger[0].e.mass);
          if (mate && dist(mate, c0) - mate.r > 400) { const dx = mate.x - c0.x, dy = mate.y - c0.y, len = Math.hypot(dx, dy) || 1; const s = Math.hypot(vx, vy) * 0.6; vx += (dx / len) * s; vy += (dy / len) * s; }
          // упёрлись в крупного своего: убираем ту часть побега, что ведёт в него, и уходим вбок по его краю
          const bump = friendBump(h, me);
          if (bump) {
            const into = -(vx * bump.x + vy * bump.y); // >0 — бежим в соклана
            if (into > 0) { vx += bump.x * into; vy += bump.y * into; }
            const mag = Math.hypot(vx, vy), tx = -bump.y, ty = bump.x; // касательная
            if (mag < 1e-9) { vx = tx; vy = ty; } // строго напротив — вбок
            else { const side = (vx * tx + vy * ty) >= 0 ? 1 : -1; vx += tx * side * mag * 0.5; vy += ty * side * mag * 0.5; }
            vx += bump.x * Math.hypot(vx, vy) * 0.3; vy += bump.y * Math.hypot(vx, vy) * 0.3; // и чуть от него
          }
          const len = Math.hypot(vx, vy) || 1;
          move({ x: c0.x + (vx / len) * 1500, y: c0.y + (vy / len) * 1500 });
          h.mode = `убегает от «${danger[0].e.nick || '?'}»`;
          h.fleeing = true;
          if (h.farm) h.farm.stallAt = now; // пока бежим, «застрял на отдаче» не считаем
          return;
        }
      }

      // --- нет ника, кому отдавать (не зашёл / ушёл с сервера) — стоит на месте и ничего не делает ---
      const stand = (why) => { const c = centerOf(me); move(c); h.mode = why; };
      const hm = modeOf(h);
      if (hm === 'farm') { if (slotOf(h).paused) { stand('на паузе (стоит)'); return; } farmRoamTick(h, me, big, myMass, now, rawMove); return; }
      if (hm === 'exp') {
        if (slotOf(h).paused) { stand('на паузе (стоит)'); return; }
        farmRoamTick(h, me, big, myMass, now, rawMove, true, true);
        h.mode = String(h.mode || '').replace(/^фарм:/, 'EXP:') + ' · ждёт общего влива';
        return;
      }
      if (!targets.length && role !== 'farm' && hm !== 'scout') { stand(`ждёт «${targetNickOf(h) || '?'}» — нет на сервере`); return; }
      // --- режимы с мини-панели: стоять / равномерно вокруг тебя; цифра 1–4 ставит одного на паузу ---
      if (slotOf(h).paused) { stand('на паузе (стоит)'); return; }
      if (hm === 'stand') { stand('стоит'); return; }
      if (hm === 'scout') { // разведка: каждый в свою четверть карты — обзор на всю карту (Tab)
        const B = PD.primary.net.border;
        const cl0 = clusterOf(me);
        if (!B || !(B.width > 0)) { stand('разведка: нет границ карты'); return; }
        const live = [...helpers.values()].filter((x) => x.session && x.status === 'alive').map((x) => x.index).sort();
        const k = Math.max(0, live.indexOf(h.index)), n = Math.max(1, live.length);
        const SPOTS = { 1: [[0.5, 0.5]], 2: [[0.27, 0.5], [0.73, 0.5]], 3: [[0.27, 0.3], [0.73, 0.3], [0.5, 0.75]], 4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]] }[Math.min(4, n)];
        const sp = SPOTS[k % SPOTS.length];
        const p = { x: B.left + B.width * sp[0], y: B.top + B.height * sp[1] };
        if (dist(cl0, p) < Math.max(150, cl0.r * 0.5)) stand('разведка: на точке');
        else { move(detour(h, cl0, p, cl0.r, big.mass, -1, false)); h.mode = 'разведка: плывёт на точку'; }
        return;
      }
      if (hm === 'spread') {
        const oc = centerOf(targets);
        let ownR = 0; for (const c of targets) ownR = Math.max(ownR, dist(c, oc) + c.r);
        const cl0 = clusterOf(me);
        const live = [...helpers.values()].filter((x) => x.session && x.status === 'alive').map((x) => x.index).sort();
        const k = Math.max(0, live.indexOf(h.index)), n = Math.max(1, live.length);
        const ang = -Math.PI / 2 + (k / n) * Math.PI * 2;
        const rad = ownR + cl0.r + 700;
        const p = { x: oc.x + Math.cos(ang) * rad, y: oc.y + Math.sin(ang) * rad };
        if (dist(cl0, p) < Math.max(80, cl0.r * 0.4)) stand('на своей точке');
        else { move(detour(h, cl0, p, cl0.r, big.mass, -1, false)); h.mode = 'плывёт на свою точку'; } // в тебя не заплывает
        return;
      }

      // --- Селфид: отдельный режим — авто-W, пробелы в тебя без остановки, себе оставляет sfKeep ---
      if (hm === 'selffeed') { selfFeedTick(h, me, big, myMass, now, move, targets); return; }
      if (h.capAlt && capAltTick(h, me, big, myMass, now, rawMove)) return;

      // --- 1b. задача от командира (эстафета, курьер, ожидание); нет задачи — обычное поведение ---
      if (h.task && cfg.cmd.on && runTask(h, me, big, myMass, now, move)) return;

      // --- 2. фермер: ест до 2–3к → несёт ближайшему соклану → оставляет себе 100 ---
      if (role === 'farm') { farmTick(h, me, big, myMass, now, move); return; }

      if (!targets.length) { stand('нет цели — стоит'); return; }

      const t = nearest(targets, big);
      const edgeTo = (p) => {
        let e = Infinity;
        for (const c of me) e = Math.min(e, dist(c, p) - c.r - (p.r || 0));
        return e;
      };

      // --- кормилец ---
      // Каждую жизнь свой «характер»: rush — пробелы сразу; approach — подплыть и делиться рядом;
      // farm — сперва пособирать еду; escort — покружить рядом; zigzag — подходит зигзагом;
      // intercept — перехватывает по ходу твоего движения; shadow — идёт за тобой, потом отдаёт.
      // Охота: твоя часть 22 500–32 500 + хватает массы — найти вирус (даже далёкий), подогнать
      // выстрелами к части и взорвать; кусков 1 или 64 — без соединения. Точный укол: стреляет,
      // только когда стоит на линии «он — вирус — часть» и почти остановился.
      if (role === 'feed') {
        const cl = clusterOf(me);
        const ownerNick = targetNickOf(h);
        const setState = (st) => { h.fstate = st; h.stateAt = now; };
        const startBurst = () => { setState('burst'); h.burstLeft = burstCount(h); h.burstTotal = h.burstLeft; h.spreadAt = 0; };
        const releaseClaim = () => { if (h.plan && claimedParts.get(h.plan.partId) === h.id) claimedParts.delete(h.plan.partId); h.plan = null; h.hopWaitUntil = 0; h.hopFrom = null; h.double = false; };
        // кому отдавать: ближайшая твоя часть, которая ещё НЕ в потолке (иначе масса сгорит)
        const tf = feedTargetFor(h, targets, cl);

        if (h.fstate === 'start') {
          h.tactic = 'rush'; // 2.9.4: всегда рывок — без «идёт за тобой», «эскорт», «подкормиться» и т.п.
          h.temper = 'sharp'; h.rebursts = temperOf(h).rebursts;
          h.moveStyle = pickWeighted(cfg.moveStyles); h.styleSide = Math.random() < 0.5 ? 1 : -1;
          h.lifeDelayUntil = now + rnd(0, speedP().delay);
          h.travelSplits = 2;
          h.approachAt = cfg.splitDistance * rnd(1.0, 1.4); // пробелы чуть раньше — не подползает вплотную
          h.tacticUntil = now + (h.tactic === 'farm' ? rnd(2000, 5000) : h.tactic === 'escort' ? rnd(1500, 4000) : h.tactic === 'shadow' ? rnd(1500, 3500) : 0);
          h.zigPhase = rnd(0, Math.PI * 2);
          setState('plan');
        }
        if (now < (h.lifeDelayUntil || 0)) { if (targets.length) move(centerOf(targets)); h.mode = 'заспавнился'; return; }

        // двойной укол от командира: вторым вирусом по той же части
        if (h.forcedPlan && ['plan', 'swim', 'farm', 'escort', 'zig', 'shadow', 'capped'].includes(h.fstate)) {
          h.plan = h.forcedPlan; h.forcedPlan = null; h.double = true;
          h.ejects = 0; h.vMax = 0; h.phase = 'go'; h.missed = 0; h.shotsSinceGain = 0; h.lastVirusMass = 0;
          setState('hunt');
        }
        // Укол — в первую очередь: со спавна (до пробелов) и пока плывёт. Без случайности, раз в 0,25 с.
        // колоть решает только целой клеткой (сразу после спавна) — не разворачивается с кусками посреди пути
        const canHunt = explodeOn() && cl.mass >= cfg.explodeMinOwnMass && now > (h.explodeCdUntil || 0) && me.length <= 2 && ['plan', 'capped'].includes(h.fstate);
        if (canHunt && ['plan', 'swim', 'farm', 'escort', 'zig', 'shadow', 'capped'].includes(h.fstate) && now >= (h.huntCheckAt || 0)) {
          h.huntCheckAt = now + 250;
          const allCapped = !tf;
          const plan = findHuntPlan(h, cl, targets, allCapped ? cfg.virusSearchRadiusCapped : cfg.virusSearchRadius);
          if (plan) {
            h.plan = plan; claimedParts.set(plan.partId, h.id);
            huntDeadline(h, cl, targets.find((c) => c.id === plan.partId), viruses().get(plan.virusId), now);
            h.ejects = 0; h.vMax = 0; h.phase = 'go'; h.missed = 0; h.shotsSinceGain = 0; h.lastVirusMass = 0;
            setState('hunt');
          }
        }

        if (h.fstate === 'hunt') {
          const part = targets.find((c) => c.id === h.plan.partId);
          let virus = viruses().get(h.plan.virusId);
          const partOk = part && inPopRange(part.mass);
          if (!partOk) { // часть взорвалась (или ушла из диапазона) — отдаём массу
            releaseClaim(); h.explodeCdUntil = now + cfg.explodeCooldownMs; startBurst();
          } else if (now > (h.huntDeadline || Infinity)) {
            // застрял (не может подойти / не попадает) — бросает укол, чтобы не держать роль «колющего»;
            // колоть пойдёт другой (или он же, но другим вирусом), а этот отдаёт массу
            releaseClaim(); h.explodeCdUntil = now + 5000; h.huntDeadline = 0; startBurst();
          } else {
            const shot = virus && h.vMax && virus.mass < h.vMax - 1;
            if (!virus || shot || h.hopWaitUntil) {
              const old = h.hopFrom || virus || h.lastVirus;
              if (!h.hopWaitUntil) { h.hopWaitUntil = now + 900; h.hopFrom = old; }
              const nv = old && nextVirusAfterHop(old, part, h);
              const again = viruses().get(h.plan.virusId); // старый вирус на месте (после выстрела снова 100)
              if (nv && h.plan.hops < cfg.maxHops) { // долетел ближе — колем новым
                huntDeadline(h, cl, part, nv, now);
                h.plan.virusId = nv.id; h.plan.hops++; h.ejects = 0; h.vMax = 0; h.phase = 'go'; virus = nv; h.missed = 0; h.shotsSinceGain = 0; h.lastVirusMass = 0;
                h.hopWaitUntil = 0; h.hopFrom = null;
              } else if (now < h.hopWaitUntil && h.plan.hops < cfg.maxHops) {
                move(cl); h.mode = 'ждёт, куда улетит вирус'; return; // стоит на месте (к части не лезет — съест)
              } else if (again && h.plan.hops < cfg.maxHops) { // новый не нашёлся — стреляем тем же ещё раз
                huntDeadline(h, cl, part, again, now);
                h.plan.hops++; h.ejects = 0; h.vMax = 0; h.phase = 'go'; virus = again; h.missed = 0; h.shotsSinceGain = 0; h.lastVirusMass = 0;
                h.hopWaitUntil = 0; h.hopFrom = null;
              } else {
                const re = findHuntPlan(h, cl, targets, 3500); // другой вирус — только рядом с частью, через всю карту не плывёт
                if (re && re.partId === h.plan.partId) { huntDeadline(h, cl, part, viruses().get(re.virusId), now); h.plan.virusId = re.virusId; h.plan.hops++; h.ejects = 0; h.vMax = 0; h.phase = 'go'; virus = viruses().get(re.virusId); h.hopWaitUntil = 0; h.hopFrom = null; }
                else { releaseClaim(); h.explodeCdUntil = now + cfg.explodeCooldownMs; startBurst(); }
              }
            }
            if (h.fstate === 'hunt' && virus) {
              h.lastVirus = virus;
              if (h.ejects >= cfg.ejectsPerHop || cl.mass < cfg.explodeMinOwnMass * 0.4) {
                releaseClaim(); h.explodeCdUntil = now + cfg.explodeCooldownMs * 2; startBurst();
              } else if (shootVirus(h, me, cl, part, virus, now, rawMove)) {
                return;
              }
            }
          }
        }

        // все твои части в потолке — кормить некуда: держится рядом и фармит, пока не появится куда
        let tfx = tf;
        if (!tf && h.fstate !== 'hunt') {
          // все твои части в лимите 32 500 — вливать НЕЛЬЗЯ (масса сгорит). Едем к ближайшему вирусу
          // у самой большой части и колем, как только появится свободный вирус.
          if (h.fstate !== 'capped') setState('capped');
          // колет другой — ждём прямо у тебя (каждый со своей стороны): как только часть взорвут
          // и появятся мелкие части, сразу распробеливаемся в них
          const hunter = liveHunters(h).find((x) => targetNickOf(x) === ownerNick);
          const big2 = targets.reduce((a, c) => (!a || c.mass > a.mass ? c : a), null);
          const oc = centerOf(targets);
          let ownR = 0; for (const c of targets) ownR = Math.max(ownR, dist(c, oc) + c.r);
          const ang = h.index * 1.57;
          const rad = ownR + cl.r + 700; // подальше: твои полные части двигаются и иначе съедают ждущего (масса сгорает)
          const spot = { x: oc.x + Math.cos(ang) * rad, y: oc.y + Math.sin(ang) * rad };
          if (hunter || !viruses().size || !explodeOn()) { if (!middlePour(h, me, big, targets, now, rawMove)) move(spot); } // колоть некому/нечем — сразу в середину
          else { // никто не колет, но свободного плана не нашлось — подтягиваемся к вирусу у самой большой части
            let nv = null, nd = Infinity;
            for (const v of viruses().values()) { const d = dist(v, big2); if (d < nd) { nd = d; nv = v; } }
            move(nv ? standPoint(big2, nv, cl.r) : spot); h.mode = 'все части в лимите — идёт колоть';
          }
          return;
        }
        if (h.fstate === 'capped' && tfx) setState('swim');
        // Куда отдавать: конкретная твоя часть (запоминаем её id, чтобы прицел не прыгал),
        // не в лимите и такая, что МОЖЕТ съесть кусок помощника. Разные помощники — разные части.
        let bigPiece = 0;
        for (const c of me) bigPiece = Math.max(bigPiece, c.mass);
        const fp = pickFeedPart(h, targets, cl, bigPiece);
        const t2 = fp || tfx || t;
        const spreadT = null;
        const aimBase = t2;
        const aim = lead(aimBase, ownerNick, h.tactic === 'intercept' ? cfg.cmd.leadSec * 2.5 : cfg.cmd.leadSec);

        if (h.fstate === 'plan') {
          // заспавнился — сразу распробелился в твою сторону, дальше плывёт и отдаёт
          if (h.tactic === 'rush') startBurst();
          else if (h.tactic === 'farm') setState('farm');
          else if (h.tactic === 'escort') setState('escort');
          else if (h.tactic === 'zigzag') setState('zig');
          else if (h.tactic === 'shadow') setState('shadow');
          else setState('swim');
        }
        if (h.fstate === 'farm') {
          const food = now < h.tacticUntil && foodNear(cl, 1800);
          if (food && !unsafePoint(h, food, cl.mass)) { move(food); h.mode = 'фармит еду'; return; }
          if (now >= h.tacticUntil || !food) setState('swim');
        }
        if (h.fstate === 'escort') {
          if (now < h.tacticUntil) {
            const ang = h.index * 1.6 + now / 8000;
            const rad = t2.r + cl.r + cfg.orbitGap;
            move(wobble(h, { x: t2.x + Math.cos(ang) * rad, y: t2.y + Math.sin(ang) * rad }, 80));
            h.mode = 'кружит рядом';
            return;
          }
          setState('swim');
        }
        if (h.fstate === 'shadow') {
          if (now < h.tacticUntil) {
            // держится позади тебя по ходу движения
            const mv = world.motion.get(ownerNick) || { vx: 0, vy: 0 };
            const sp = Math.hypot(mv.vx, mv.vy);
            const ux = sp > 40 ? -mv.vx / sp : Math.cos(h.index * 1.9), uy = sp > 40 ? -mv.vy / sp : Math.sin(h.index * 1.9);
            const back = t2.r + cl.r + 900;
            move(wobble(h, { x: t2.x + ux * back, y: t2.y + uy * back }, 70));
            h.mode = 'идёт за тобой';
            return;
          }
          setState('swim');
        }
        if (h.fstate === 'burst') {
          // на пути к твоей части чужой крупный — куски улетят ему: сначала обходим, пробелы — потом
          const close = cfg.avoid === 'always' && world.others.length ? enemyClose(h, me, big) : null; // жёстко: не ждём, пока чужой отойдёт
          if (close) { move(aim); h.mode = `рядом «${close.nick || '?'}» — пробелы, как отойдёт`; return; } // вплотную к чужому — не делимся вообще
          if (cfg.avoid === 'always' && world.others.length && avoidEnemies(h, centerOf(me), aim, big) !== aim) {
            if (!h.blockSince) h.blockSince = now;
            if (now - h.blockSince < 4000) { move(aim); h.mode = `обходит «${h.avoiding}», пробелы потом`; return; }
          } else h.blockSince = 0;
          rawMove(aim);
          wantHands(h, now);
          if (!hasHands(h)) {
            // не стоим без дела: клавиши заняты — просто заплываем в твою свободную часть (она нас съест целиком)
            let bigM = 0; for (const c of me) bigM = Math.max(bigM, c.mass);
            if (t2 && !isCapped(t2) && t2.mass > bigM * 1.35 && !isSat(ownerNick, now)) { rawMove({ x: t2.x, y: t2.y }); h.mode = 'клавиши заняты — заплывает в тебя'; return; }
            const who = handsHolderIndex(); h.mode = who ? `ждёт пробел (пробелит П${who})` : 'ждёт пробел'; return;
          }
          if (h.burstLeft > 0 && now - h.lastSplit >= (h.nextGap || 0)) { h.lastSplit = now; h.nextGap = splitGap(h); h.burstLeft--; net.sendSplit(); }
          const tl = temperOf(h).label;
          h.mode = `пробелы ${h.burstTotal - h.burstLeft}/${h.burstTotal}${tl ? ' · ' + tl : ''}`;
          if (h.burstLeft <= 0) { setState('swim'); releaseTurn(h, ownerNick, now); releaseHands(h, now); h.nearSince = 0; }
          return;
        }
        const edge = edgeTo(t2);
        const near = edge < (h.approachAt || cfg.splitDistance);
        // рядом с тобой одной-двумя клетками (куски успели склеиться по дороге) — серия пробелов
        // склеился в один шар по дороге (или в него влил другой компаньон) — снова распробелиться
        // склеился в один шар (или в него влил другой компаньон) — не «убегает» серией пробелов, а как человек:
        // один пробел в твою сторону и дальше тащит массу; серия — уже у тебя
        if ((h.fstate === 'swim' || h.fstate === 'zig') && me.length === 1 && cl.mass >= cfg.reburstMinMass && !near && now - (h.stateAt || 0) > 1200 && now - (h.oneSplitAt || 0) > 2500 && !(cfg.avoid !== false && enemyClose(h, me, big, 900))) {
          move(aim); wantHands(h, now);
          if (hasHands(h)) { rawMove(aim); net.sendSplit(); h.oneSplitAt = now; h.lastSplit = now; releaseHands(h, now); h.mode = 'склеился — пробел к тебе, тащит массу'; return; }
        }
        const wantsBurst = (h.fstate === 'swim' || h.fstate === 'zig') && me.length <= 2 && near && !(cfg.avoid !== false && enemyClose(h, me, big));
        // между нами и частью стоит часть в лимите — куски полетят в неё и сгорят: сперва обогнуть
        if (wantsBurst) { move(aim); startBurst(); return; }
        // зависание: висит у твоей части, а масса не уходит — сменить часть и (если кусков мало) поделиться ещё
        if (h.fstate === 'swim' && edge < 300) {
          if (!h.nearSince) { h.nearSince = now; h.nearMass = cl.mass; }
          else if (now - h.nearSince > 1500) {
            if (cl.mass > h.nearMass * 0.9) {
              h.badParts = h.badParts || new Map();
              if (h.feedPartId) h.badParts.set(h.feedPartId, now + 4000); // эту часть пару секунд не берём
              h.feedPartId = null;
              if (me.length <= 16) { move(aim); startBurst(); h.nearSince = 0; h.mode = 'не вливается — делится мельче'; return; }
            }
            h.nearSince = now; h.nearMass = cl.mass;
          }
        } else h.nearSince = 0;
        if (h.fstate === 'zig') {
          // подход зигзагом: смещается вбок от прямой, ближе — меньше
          const d = dist(cl, t2), ux = (t2.x - cl.x) / (d || 1), uy = (t2.y - cl.y) / (d || 1);
          const amp = Math.min(600, d * 0.25) * Math.sin(now / 450 + h.zigPhase);
          move({ x: t2.x - uy * amp, y: t2.y + ux * amp });
          h.mode = 'подходит зигзагом';
          return;
        }
        const far = dist(cl, t2);
        let goal = aim, how = '';
        if (far > 1400) {
          const ux = (aim.x - cl.x) / (far || 1), uy = (aim.y - cl.y) / (far || 1), nxv = -uy * h.styleSide, nyv = ux * h.styleSide;
          const st = h.moveStyle;
          if (st === 'wobble') { goal = wobble(h, aim, 160); how = ' · покачиваясь'; }
          else if (st === 'arc') { const off = Math.min(1400, far * 0.45); goal = { x: aim.x + nxv * off, y: aim.y + nyv * off }; how = ' · по дуге'; }
          else if (st === 'spiral') { const a = now / 700; const off = Math.min(900, far * 0.3); goal = { x: aim.x + Math.cos(a) * off, y: aim.y + Math.sin(a) * off }; how = ' · по спирали'; }
          else if (st === 'slide') { const off = Math.min(700, far * 0.25) * (Math.sin(now / 1300 + h.index) > 0 ? 1 : -1); goal = { x: aim.x + nxv * off, y: aim.y + nyv * off }; how = ' · смещаясь'; }
        }
        move(goal); // прямо в твою часть, как курсором с вкладки
        h.mode = (h.tactic === 'intercept' ? 'перехватывает тебя' : 'плывёт в тебя') + how;
        return;
      }

      // --- 3. охранник ---
      const ownerCenter = (() => {
        let x = 0, y = 0, m = 0;
        for (const c of targets) { x += c.x * c.mass; y += c.y * c.mass; m += c.mass; }
        return m ? { x: x / m, y: y / m } : t;
      })();
      let ownerR = 0;
      for (const c of targets) ownerR = Math.max(ownerR, dist(c, ownerCenter) + c.r);

      // 3a. перекрыть угрозу
      const block = guardPlan.get(h.id);
      if (block) { move(block); h.mode = 'прикрывает тебя'; return; }
      const cover = coverPlan.get(h.id); // командир: прикрыть кормильца, пока он колет/делится
      if (cover) { move(cover.p); h.mode = `прикрывает П${cover.who}`; return; }

      // 3b. набрал лишнего — отнести хозяину понемногу (W)
      if (cfg.guardGiveW && (myMass > h.spawnMass + cfg.giveSurplus || h.giving)) {
        h.giving = myMass > h.spawnMass + 150;
        if (h.giving) {
          move(t);
          h.mode = 'подкармливает';
          if (edgeTo(t) < 250) wantHands(h, now);
          if (edgeTo(t) < 250 && hasHands(h) && now - h.lastEject >= 120) { h.lastEject = now; net.sendEject(); }
          return;
        }
      }

      // 3c. еда рядом с хозяином
      const food = foodNear(ownerCenter, ownerR + cfg.forageRadius);
      if (food && dist(food, ownerCenter) > ownerR + 50) {
        move(food);
        h.mode = 'собирает еду';
        return;
      }

      // 3d. кружит вокруг хозяина
      const slots = [...helpers.values()].filter((x) => slotOf(x).role === 'guard').map((x) => x.id).sort();
      const k = Math.max(0, slots.indexOf(h.id));
      const ang = (k / Math.max(1, slots.length)) * Math.PI * 2 + (cfg.alive ? now / 9000 : 0);
      const rad = ownerR + big.r + cfg.orbitGap;
      move(wobble(h, { x: ownerCenter.x + Math.cos(ang) * rad, y: ownerCenter.y + Math.sin(ang) * rad }, 60));
      h.mode = 'охраняет';
    }

    // ---------- клан, враги, фермер ----------
    const tag = () => norm(cfg.clanTag);
    /** Сокланы: в нике есть знак клана (например «王 vaas»). */
    const isClan = (c) => !!tag() && c.nick.includes(tag());
    /**
     * Свои: сокланы + ТЫ + те, кому помощники отдают массу (даже без знака).
     * В 0.12 ты без знака считался врагом — кормилец убегал бы от собственного хозяина.
     */
    let protectedNicks = new Set();
    function refreshProtected() {
      const s = new Set([norm(mainNick())]);
      if (!SELF.has(norm(cfg.defaultTarget))) s.add(norm(cfg.defaultTarget));
      for (const sl of cfg.slots) { if (!SELF.has(norm(sl.target))) s.add(norm(sl.target)); if (sl.nick) s.add(norm(sl.nick)); }
      s.delete('');
      protectedNicks = s;
    }
    const extFriend = (c) => { try { return typeof window.__pdcFriend === 'function' && window.__pdcFriend(c); } catch { return false; } }; // клиент: игроки клана и их компаньоны
    const isFriend = (h, c) => isClan(c) || protectedNicks.has(c.nick) || recvList().includes(c.nick) || extFriend(c) || (!!h && !!h.allTarget && c.nick === h.allTarget) || (!!h && !!h.capAlt && c.nick === h.capAlt) || (!!cfg.feedList && cfg.feedList.length > 0 && cfg.feedList.some((n) => norm(n) === c.nick)); // кого кормим — не враг
    const centerOf = (cells) => {
      let x = 0, y = 0, m = 0;
      for (const c of cells) { x += c.x * c.mass; y += c.y * c.mass; m += c.mass; }
      return m ? { x: x / m, y: y / m } : { x: cells[0].x, y: cells[0].y };
    };
    /** Враги, которые могут съесть хоть одну клетку помощника, и уже близко. */
    function dangersFor(h, me) {
      const out = [];
      // мелкие обрывки (< 10% массы) не спасаем: иначе весь помощник бегает из-за копеечного куска
      const total = me.reduce((a, c) => a + c.mass, 0);
      const worth = me.length > 1 ? me.filter((c) => c.mass >= total * 0.1) : me;
      for (const e of world.others) {
        if (isFriend(h, e)) continue;
        let best = null;
        for (const c of worth) {
          if (e.mass < c.mass * 1.25) continue; // съесть не может
          // если враг может долететь делением (его половина всё ещё больше) — зона шире
          const reach = cfg.fleeRadius + (e.mass / 2 > c.mass * 1.25 ? e.r * 2 : 0);
          const gap = dist(e, c) - e.r - c.r;
          if (gap < reach && (!best || gap < best.gap)) best = { e, gap, ratio: e.mass / c.mass };
        }
        if (best) out.push(best);
      }
      return out.sort((a, b) => a.gap - b.gap);
    }
    /** Своя клетка вплотную к своему, когда кто-то из двоих может съесть другого (крупный — нас, мелкого — мы) — направление «прочь» или null. */
    function friendBump(h, me) {
      let bx = 0, by = 0, hit = false;
      for (const c of me) {
        for (const e of world.others) {
          if (!isFriend(h, e)) continue;
          if (e.mass < c.mass * 1.25 && c.mass < e.mass * 1.25) continue; // равные — не съедят друг друга
          const d = dist(e, c), gap = d - e.r - c.r;
          if (gap < 80) { bx += (c.x - e.x) / (d || 1); by += (c.y - e.y) / (d || 1); hit = true; }
        }
      }
      if (!hit) return null;
      const l = Math.hypot(bx, by) || 1;
      return { x: bx / l, y: by / l };
    }
    /** Опасна ли точка (еда/колючка) — рядом с ней враг, который может нас съесть. */
    function unsafePoint(h, p, myBigMass) {
      for (const e of world.others) {
        if (isFriend(h, e)) {
          // свой любого размера: не лезем за едой вплотную — иначе он съест нас или мы его
          if (dist(e, p) - e.r < 200) return true;
          continue;
        }
        // враг — только если может нас съесть, и держимся далеко
        if (e.mass >= myBigMass * 1.25 && dist(e, p) - e.r < cfg.fleeRadius) return true;
      }
      return false;
    }
    /** Ближайший свой (знак клана в нике); minMass — кто крупнее этого. */
    function nearestFriend(h, from, maxDist = Infinity, minMass = 0) {
      let best = null, bd = Infinity;
      for (const c of world.others) {
        if (!isFriend(h, c) || c.mass < minMass) continue;
        const d = dist(c, from);
        if (d < maxDist && d < bd) { bd = d; best = c; }
      }
      return best;
    }
    const randGoal = () => cfg.farmMinMass + Math.random() * Math.max(0, cfg.farmMaxMass - cfg.farmMinMass);

    function farmTick(h, me, big, myMass, now, move) {
      if (!h.farm) h.farm = { state: 'eat', goal: randGoal(), stallAt: now, stallMass: myMass, roam: null, roamAt: 0 };
      const f = h.farm;
      const ctr = centerOf(me);

      // любая наша клетка трётся о крупного своего — сначала отойти (кроме момента деления в него)
      const bump = friendBump(h, me);
      if (bump && now - h.lastSplit > 1200) {
        move({ x: ctr.x + bump.x * 700, y: ctr.y + bump.y * 700 });
        f.stallAt = now; h.mode = 'не лезет в соклана';
        return;
      }

      if (f.state === 'eat' && myMass >= f.goal) { f.state = 'give'; f.wOnly = false; f.stallAt = now; f.stallMass = myMass; }
      // командир: другой фермер уже отдаёт тому же — подождать очередь, поедая еду рядом
      if (f.state === 'give' && h.task && h.task.type === 'queue' && cfg.cmd.on) {
        const food = foodNear(ctr, 900);
        if (food && !unsafePoint(h, food, big.mass)) move(food); else move(wobble(h, ctr, 120));
        f.stallAt = now; h.mode = `ждёт очередь за П${(helpers.get(h.task.peer) || {}).index || '?'}`;
        return;
      }

      // --- отдать массу ---
      if (f.state === 'give') {
        // кому: ближайший соклан, который сможет съесть то, что мы выплёвываем
        const mate = nearestFriend(h, ctr);
        if (!mate) { f.state = 'eat'; f.goal = myMass + 500; h.mode = 'нет соклана рядом — ем дальше'; }
        else {
          if (myMass <= cfg.keepMass + 40) { f.state = 'eat'; f.wOnly = false; f.goal = randGoal(); h.mode = 'отдал'; return; }
          // застряли: масса 3 с не падает (сервер не даёт плеваться/делиться) — снова есть
          if (myMass < f.stallMass - 20) { f.stallMass = myMass; f.stallAt = now; }
          else if (now - f.stallAt > 3000) {
            // деление не доходит до соклана (он мелкий/далеко) — дальше только W; если и W не идёт — снова есть
            if (!f.wOnly) { f.wOnly = true; f.stallAt = now; }
            else { f.state = 'eat'; f.wOnly = false; f.goal = myMass + 500; h.mode = 'не получается отдать'; return; }
          }
          // считаем по главной клетке: к соклану не влезаем (он крупнее — съест целиком вместе с «оставить себе»)
          const edge = dist(big, mate) - big.r - mate.r;
          const ux = (mate.x - big.x) / (dist(big, mate) || 1), uy = (mate.y - big.y) / (dist(big, mate) || 1);
          const aim = { x: big.x + ux * 8, y: big.y + uy * 8 }; // курсор чуть впереди себя: смотрим на соклана, почти стоим
          if (edge < 70) { // слишком близко — отходим, ничего не отдаём
            move({ x: big.x - ux * 600, y: big.y - uy * 600 }); f.stallAt = now; h.mode = 'отходит от соклана'; return;
          }
          if (edge <= 260) move(aim); else move(mate);
          const who = `→ ${mate.nick || 'соклан'}`;
          if (edge > cfg.splitDistance) { h.mode = `несёт ${myMass.toLocaleString('ru-RU')} ${who}`; return; }
          // крупно: делимся в соклана (если он съест половинку); мелко — W до остатка keepMass
          const half = big.mass / 2;
          wantHands(h, now);
          if (!hasHands(h)) { h.mode = `у ${mate.nick || 'соклана'} — ждёт клавиши`; return; }
          if (!f.wOnly && me.length < 4 && myMass > cfg.keepMass * 6 && mate.mass > half * 1.3 && now - h.lastSplit >= 600) {
            h.session.net.sendMouseMove(Math.floor(mate.x), Math.floor(mate.y)); // кусок летит точно в соклана
            h.lastSplit = now; h.session.net.sendSplit(); h.mode = `делится ${who}`; return;
          }
          if (edge < 260 && now - h.lastEject >= cfg.ejectIntervalMs) { h.lastEject = now; h.session.net.sendEject(); }
          h.mode = `отдаёт W ${who}`;
          return;
        }
      }

      // --- есть ---
      const bigMass = big.mass;
      // колючка: если мы больше неё в 1,33 раза (разлетимся на куски — потом соберёмся)
      if (cfg.eatViruses) {
        let bv = null, bd = 1500;
        for (const v of world.viruses.values()) {
          if (bigMass < v.mass * 1.33) continue;
          const d = dist(v, big);
          if (d < bd && !unsafePoint(h, v, bigMass)) { bd = d; bv = v; }
        }
        if (bv) { move(bv); h.mode = `ест колючку · ${myMass.toLocaleString('ru-RU')}/${Math.round(f.goal).toLocaleString('ru-RU')}`; return; }
      }
      // еда: ближайшая безопасная к центру своих клеток
      let food = null, fd = 3000;
      for (const p of world.food) {
        const d = dist(p, ctr);
        if (d < fd && !unsafePoint(h, p, bigMass)) { fd = d; food = p; }
      }
      if (food) { move(food); h.mode = `ест · ${myMass.toLocaleString('ru-RU')}/${Math.round(f.goal).toLocaleString('ru-RU')}`; return; }
      // еды не видно — бродим: к соклану, если есть, иначе в случайную точку рядом
      if (!f.roam || now > f.roamAt || dist(ctr, f.roam) < 150) {
        const mate = nearestFriend(h, ctr);
        const a = Math.random() * Math.PI * 2;
        const base = mate || ctr;
        f.roam = { x: base.x + Math.cos(a) * 1500, y: base.y + Math.sin(a) * 1500 };
        f.roamAt = now + 8000;
      }
      move(wobble(h, f.roam, 120));
      h.mode = 'ищет еду';
    }

    // ---------- охрана: угрозы и кто их перекрывает (считаем раз в тик на всех) ----------
    let guardPlan = new Map(); // helperId -> {x, y} точка перекрытия
    function planGuards() {
      guardPlan = new Map();
      const guards = [...helpers.values()].filter((h) => h.session && h.status === 'alive' && !h.session.active && !h.order && !cfg.recordMode && slotOf(h).role === 'guard');
      if (!guards.length) return;
      const byOwner = new Map();
      for (const g of guards) {
        const n = targetNickOf(g);
        if (!byOwner.has(n)) byOwner.set(n, []);
        byOwner.get(n).push(g);
      }
      // самая большая клетка охранника (раньше бралась первая попавшаяся)
      const bigOf = (g) => { let b = null; for (const c of g.me || []) if (!b || c.r > b.r) b = c; return b; };
      byOwner.forEach((gs, ownerNick) => {
        const owner = targetCells(ownerNick);
        if (!owner.length) return;
        // чужие клетки, которые могут съесть часть хозяина и уже близко (из снимка мира)
        const threats = [];
        for (const cv of world.others) {
          if (cv.nick === ownerNick || isFriend(null, cv)) continue;
          let victim = null, vd = Infinity;
          for (const o of owner) {
            const d = dist(cv, o) - o.r - cv.r;
            if (d < cfg.guardRadius && cv.mass > o.mass * cfg.threatRatio && d < vd) { vd = d; victim = o; }
          }
          if (victim) threats.push({ ...cv, d: vd, victim });
        }
        threats.sort((a, b) => a.d - b.d);
        const free = gs.slice();
        for (const t of threats) {
          if (!free.length) break;
          const v = t.victim;
          const dx = t.x - v.x, dy = t.y - v.y, len = Math.hypot(dx, dy) || 1;
          // встаём у края хозяина со стороны угрозы — ближайший свободный охранник
          let gi = 0, gd = Infinity;
          free.forEach((g, i) => {
            const c = bigOf(g);
            if (!c) return;
            const d = dist(c, t);
            if (d < gd) { gd = d; gi = i; }
          });
          const g = free.splice(gi, 1)[0];
          const gr = (bigOf(g) || { r: 300 }).r;
          const k = v.r + gr + 40;
          guardPlan.set(g.id, { x: v.x + (dx / len) * k, y: v.y + (dy / len) * k });
        }
      });
    }

    // ---------- командир: комбинации на всю команду ----------
    // Раз в 0,5 с раздаёт задачи там, где это выгодно. Нет задачи — помощник играет как обычно.
    // потолок массы сервера: из твоего окна, а если там ещё нет — из окон компаньонов (последнее известное по серверу)
    const capMem = new Map();
    const capMass = () => {
      const srv = PD.primary.net.wsServer || '';
      let v = Number(PD.primary.net.serverSettings && PD.primary.net.serverSettings.playerMaxMass) || 0;
      if (!(v > 0)) for (const hh of helpers.values()) { const n = hh.session && hh.session.net; const x = Number(n && n.serverSettings && n.serverSettings.playerMaxMass) || 0; if (x > 0 && (!srv || n.wsServer === srv)) { v = x; break; } }
      if (v > 0) capMem.set(srv, v); else v = capMem.get(srv) || 0;
      return v > 0 ? v : cfg.sfOn ? 200000 : 32500;
    };
    // настоящий потолок, если сервер сообщил не тот: узнаём сами, когда масса у игрока перестала расти,
    // а его части стоят на одной высоте (например 22 500). Увидели часть крупнее — значит не потолок, забываем.
    const learnedCap = new Map(); // сервер → масса
    const effCap = () => { const l = learnedCap.get(PD.primary.net.wsServer || ''); const c = capMass(); return l && l < c ? l : c; };
    function learnCap(cells) {
      let mx = 0, tot = 0, top = 0;
      for (const c of cells) { mx = Math.max(mx, c.mass); tot += c.mass; }
      if (mx < 8000) return;
      for (const c of cells) if (c.mass >= mx * 0.97) top += c.mass;
      if (top < tot * 0.6) return; // нет «полки» — потолок не угадать
      let v = mx;
      for (const k of [12500, 22500, 32500, 45000, 65000]) if (mx >= k * 0.95 && mx <= k * 1.01) v = k;
      if (v < capMass()) learnedCap.set(PD.primary.net.wsServer || '', v);
    }
    function forgetCapIfBigger() { // кто-то крупнее «потолка» — значит это был не потолок
      const k = PD.primary.net.wsServer || '', l = learnedCap.get(k);
      if (!l) return;
      for (const cells of world.byNick.values()) for (const c of cells) if (c.mass > l * 1.04) { learnedCap.delete(k); return; }
    }
    const isCapped = (c) => { const cap = effCap(); return c.mass >= cap - Math.max(400, cap * 0.015); }; // 32 500 → от ~32 000 уже «полная»
    function feedTargetFor(h, targets, from) {
      if (cfg.cmd.noWaste === false) return nearest(targets, from); // «не кормить в лимит» — всегда, и без командира
      // 2.9.4: не ждём «фуллку» — свободная часть есть: в ближайшую свободную; нет — просто в ближайшую любую
      // (на MegaSplit полная часть сама делится, пока частей меньше 64 — масса не пропадает)
      if (cfg.pourAlways !== false && targets.length) { const open = targets.filter((c) => !isCapped(c)); return nearest(open.length ? open : targets, from); }
      if (h && isSat(targetNickOf(h), performance.now())) return null; // масса у него не растёт — как будто всё в лимите
      const open = targets.filter((c) => !isCapped(c));
      return open.length ? nearest(open, from) : null; // null — все части в потолке
    }
    /**
     * Прицел «веером» по твоим частям: берём ближайшие к помощнику части (не в потолке),
     * у каждого помощника свой сдвиг, и каждые 0,3–0,65 с переводим прицел на следующую.
     * Мышь у помощника одна, но куски, вылетевшие в разные моменты, летят в разные части.
     */
    function spreadTarget(h, targets, from, now) {
      if (targets.length < 2) return null;
      const open = targets.filter((c) => !isCapped(c));
      const pool = (open.length ? open : targets).slice().sort((a, b) => dist(a, from) - dist(b, from)).slice(0, 10);
      if (pool.length < 2) return pool[0] || null;
      // часть выбирается в начале серии и держится до следующей (курсор не прыгает)
      if (!h.spreadAt) {
        h.spreadIdx = ((h.spreadIdx == null ? h.index * 3 : h.spreadIdx + 1)) % pool.length;
        h.spreadAt = now;
      }
      return pool[h.spreadIdx % pool.length];
    }
    /**
     * Твоя часть, в которую помощник отдаёт массу. Выбор «липкий» (держим id, пока часть годится),
     * чтобы прицел не прыгал. Годится: не в лимите и крупнее куска помощника в 1,3 раза (иначе
     * она его не съест — помощник упрётся и зависнет). Сначала части, которые ещё никто не кормит.
     */
    /** Первое препятствие на пути from→p: твоя часть, которая нас съест (крупнее нашего самого
     *  большого куска), или вирус, об который мы лопнем. */
    function blockerOn(from, p, myR, myBig, owners, skipId, onlyCapped) {
      const dx = p.x - from.x, dy = p.y - from.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
      let best = null, bt = Infinity;
      const test = (o) => {
        const vx = o.x - from.x, vy = o.y - from.y;
        const t = vx * ux + vy * uy;
        const inside = Math.hypot(vx, vy) < o.r + myR * 0.5 + 120;
        if (!inside && (t <= 0 || t >= L + o.r)) return;
        const off = vx * uy - vy * ux;
        if ((inside || Math.abs(off) < o.r + myR * 0.6 + 60) && t < bt) { bt = t; best = o; }
      };
      for (const o of owners) if (o.id !== skipId && o.mass >= myBig * 1.15 && !(onlyCapped && !isCapped(o))) test(o);
      if (myBig > 150) for (const v of viruses().values()) if (v.id !== skipId && dist(v, p) > v.r + myR) test(v);
      return best;
    }
    /** Обход: если по прямой проплывём сквозь твою крупную часть (она съест помощника,
     *  масса сгорит в лимит и колющий пропадёт) или сквозь вирус — огибаем его по дуге. */
    function detour(h, from, p, myR, myBig, skipId, onlyCapped) {
      const now0 = performance.now();
      // точка обхода выбрана — плывём к ней, не пересчитывая каждый тик (иначе дёргается между двумя)
      if (h.detWp && now0 < h.detWp.until && dist(from, h.detWp) > myR * 0.7) return h.detWp;
      h.detWp = null;
      const owners = targetCells(targetNickOf(h));
      const o = blockerOn(from, p, myR, myBig, owners, skipId, onlyCapped);
      if (!o) return p;
      const k = o.r + myR + 220;
      const fx = from.x - o.x, fy = from.y - o.y, d0 = Math.hypot(fx, fy) || 1;
      if (d0 < o.r + myR * 0.5 + 150) { h.detWp = { x: o.x + (fx / d0) * (k + 250), y: o.y + (fy / d0) * (k + 250), until: now0 + 1200 }; return h.detWp; } // впритык — сначала отплыть
      // идём вокруг препятствия в ту сторону, где короче до цели
      const px = p.x - o.x, py = p.y - o.y;
      // сторону обхода запоминаем, чтобы не дёргаться туда-сюда у препятствия
      const now = performance.now();
      let sign = fx * py - fy * px >= 0 ? 1 : -1;
      if (h.det && now < h.det.until) { sign = h.det.sign; h.det.until = Math.max(h.det.until, now + 600); }
      else h.det = { sign, until: now + 2500 };
      const a = Math.atan2(fy, fx) + sign * Math.min(1.1, Math.acos(Math.min(1, k / d0)) + 0.35);
      const rr = Math.max(k, Math.min(d0, k * 1.15));
      h.detWp = { x: o.x + Math.cos(a) * rr, y: o.y + Math.sin(a) * rr, until: now0 + 1800 };
      return h.detWp;
    }
    /** Путь мимо крупных чужих (которые могут съесть наш самый большой кусок).
     *  Не огибаем каждого по дуге, а выбираем самый прямой СВОБОДНЫЙ коридор: пробуем направления
     *  0°, ±10°, ±20° … ±80° от цели и берём первое, где луч на 2,5 тыс. ни в кого не упирается.
     *  Направление держим ~1 с (идёт ровно, не виляет). Свободного нет — идём напролом прямо к цели. */
    function avoidEnemies(h, from, p, big) {
      const now = performance.now();
      const dx = p.x - from.x, dy = p.y - from.y, L = Math.hypot(dx, dy) || 1;
      const danger = [];
      for (const e of world.others) {
        if (isFriend(h, e) || e.mass < big.mass * 1.25) continue;
        if (dist(e, from) > L + 4000) continue;
        const zone = e.r + (e.mass / 2 > big.mass * 1.25 ? Math.min(e.r * 0.6, 700) : 0) + big.r * 0.5 + 150; // с учётом его пробела
        danger.push({ e, zone });
      }
      if (!danger.length) { h.avDir = null; return p; }
      const reach = Math.min(L, 2500);
      // запас луча: насколько самый близкий опасный дальше своей зоны от отрезка [from, from + dir*reach]
      const margin = (ux, uy) => {
        let m = Infinity;
        for (const { e, zone } of danger) {
          const vx = e.x - from.x, vy = e.y - from.y;
          let t = vx * ux + vy * uy; t = Math.max(0, Math.min(reach, t));
          m = Math.min(m, Math.hypot(vx - ux * t, vy - uy * t) - zone);
        }
        return m;
      };
      const free = (ux, uy) => margin(ux, uy) >= 0;
      const base = Math.atan2(dy, dx);
      const toP = (a) => ({ x: from.x + Math.cos(a) * reach, y: from.y + Math.sin(a) * reach });
      // держим выбранный коридор, пока он свободен и всё ещё ведёт примерно к цели
      if (h.avDir && now < h.avDir.until) {
        const a = h.avDir.a;
        let dd = Math.abs(a - base); if (dd > Math.PI) dd = 2 * Math.PI - dd;
        if (dd < 1.6 && (h.avDir.forced || free(Math.cos(a), Math.sin(a)))) { h.avoiding = h.avDir.nick; return dd < 0.02 ? p : toP(a); }
      }
      if (free(Math.cos(base), Math.sin(base))) { h.avDir = null; return p; } // прямо — свободно
      const side0 = h.avDir ? h.avDir.side : 1;
      for (let k = 1; k <= 8; k++) {
        for (const side of [side0, -side0]) {
          const a = base + side * k * (Math.PI / 18);
          if (free(Math.cos(a), Math.sin(a))) {
            const nick = (danger.sort((x, y) => dist(x.e, from) - dist(y.e, from))[0].e.nick) || '?';
            h.avDir = { a, side, until: now + 1000, nick };
            h.avoiding = nick;
            return toP(a);
          }
        }
      }
      // свободного коридора нет — напролом, но туда, где свободнее всего (в самую широкую щель)
      let bestA = base, bestM = -Infinity;
      for (let k = 0; k <= 9; k++) for (const side of k ? [1, -1] : [1]) {
        const a = base + side * k * (Math.PI / 18);
        const m = margin(Math.cos(a), Math.sin(a)) - k * 25; // при равных — ближе к цели
        if (m > bestM) { bestM = m; bestA = a; }
      }
      h.avDir = { a: bestA, side: Math.sign(bestA - base) || 1, until: now + 900, nick: 'толпу', forced: true };
      h.avoiding = 'толпу';
      return toP(bestA);
    }
    /** Рядом (вплотную) чужой, который съест наши куски после пробела — пробелить здесь нельзя. */
    function enemyClose(h, me, big, pad = 600) {
      const c0 = centerOf(me);
      let rr = 0; for (const c of me) rr = Math.max(rr, dist(c, c0) + c.r);
      for (const e of world.others) {
        if (isFriend(h, e) || e.mass < big.mass * 0.6) continue; // после пробела куски вдвое мельче
        if (dist(e, c0) - e.r - rr < pad) return e;
      }
      return null;
    }
    function pickFeedPart(h, targets, from, pieceMass) {
      if (!targets.length) return null;
      const now = performance.now();
      const bad = h.badParts || new Map();
      const ok = (c) => (cfg.cmd.noWaste === false || !isCapped(c)) && !(bad.get(c.id) > now);
      const edible = (c) => c.mass >= pieceMass * 1.3;
      const cur = h.feedPartId && targets.find((c) => c.id === h.feedPartId);
      if (cur && ok(cur) && edible(cur)) return cur;
      let pool = targets.filter((c) => ok(c) && edible(c));
      if (!pool.length) pool = targets.filter(ok); // никто не съест целиком — значит, надо мельче (поделится у части)
      if (!pool.length) return null;
      const takenBy = new Map(), incoming = new Map();
      helpers.forEach((x) => { if (x !== h && x.feedPartId && x.status === 'alive') { takenBy.set(x.feedPartId, (takenBy.get(x.feedPartId) || 0) + 1); incoming.set(x.feedPartId, (incoming.get(x.feedPartId) || 0) + (x.mass || 0)); } });
      const cap = capMass(), mine = Math.max(1, h.mass || pieceMass);
      let best = null, bs = Infinity;
      for (const c of pool) {
        let sc = dist(c, from) + (takenBy.get(c.id) || 0) * 1500;
        // часть за частью-в-лимите: куски по пути съест полная часть и масса сгорит
        for (const o of targets) if (o !== c && isCapped(o) && dist(o, from) < dist(c, from)) {
          const dx = c.x - from.x, dy = c.y - from.y, L = Math.hypot(dx, dy) || 1;
          const t = ((o.x - from.x) * dx + (o.y - from.y) * dy) / L;
          if (t > 0 && t < L && Math.abs(((o.x - from.x) * dy - (o.y - from.y) * dx) / L) < o.r + 150) sc += 2500;
        }
        // рядом с частью стоят полные — разлетевшиеся куски попадут в них
        for (const o of targets) if (o !== c && isCapped(o) && dist(o, c) < o.r + c.r + 500) sc += 900;
        // места в части мало (почти лимит, или в неё уже вливают другие) — масса сгорит: ищем, где места хватит
        const room = cap - c.mass - (incoming.get(c.id) || 0);
        if (room < mine) sc += 4000 * Math.min(1, 1 - Math.max(0, room) / mine);
        if (sc < bs) { bs = sc; best = c; }
      }
      h.feedPartId = best ? best.id : null;
      return best;
    }
    /** Упреждение: точка, где окажется хозяин через k секунд. */
    function lead(p, nick, k) {
      const mv = cfg.cmd.on && world.motion && world.motion.get(nick);
      if (!mv || !p) return p;
      return { ...p, x: p.x + mv.vx * k, y: p.y + mv.vy * k };
    }
    // ---------- «Один пробел на всех» (как человек с 5 вкладками) ----------
    // Клавиши (пробел, W для укола) в каждый момент жмёт только один помощник. Заспавнился —
    // проверил, что никто не пробелит, — распробелился — отпустил. Следующий ждёт, пока
    // освободится, и после короткой паузы (переключить вкладку) пробелит он.
    let focus = { id: null, since: 0, freeAt: 0 };
    const spawnQ = { next: 0 }; // очередь респаунов: не двое в одну миллисекунду
    /** Помощнику нужны клавиши прямо сейчас (держит или ждёт). */
    function wantHands(h, now) {
      if (!h.wantHands || now - h.wantHands > 250) h.wantSince = now;
      h.wantHands = now;
    }
    const hasHands = (h) => (!cfg.human && !HUMAN()) || focus.id === h.id;
    /** Закончил серию/укол — сразу отпускает клавиши. */
    function releaseHands(h, now) {
      if (focus.id === h.id) { focus.id = null; focus.freeAt = now + (HUMAN() ? rnd(120, 300) : rnd(speedP().sw[0], speedP().sw[1])); }
      h.wantHands = 0;
    }
    function updateFocus(now) {
      if (!cfg.human && !HUMAN()) { focus.id = null; return; }
      const alive = (x) => x && x.session && x.status === 'alive' && !x.session.active;
      const pend = (x) => HUMAN() && x.hm && (x.hm.keys > 0 || now - (x.hm.ejWantAt || 0) < 170); // рука ещё не дожала очередь
      const wantsKeys = (x) => alive(x) && (now - (x.wantHands || 0) < 250 || pend(x));
      const wantsSteer = (x) => HUMAN() && alive(x) && x.hm && now - (x.hm.steerAt || 0) < 300;
      const wants = (x) => wantsKeys(x) || wantsSteer(x);
      const cur = focus.id && helpers.get(focus.id);
      if (cur) {
        // колющий держит клавиши не дольше 1,5 с подряд, если кто-то ждёт пробел; остальные — до 6 с
        const othersWait = [...helpers.values()].some((x) => x !== cur && wants(x));
        const giverWaits = [...helpers.values()].some((x) => x !== cur && wants(x) && x.sf && x.sf.phase === 'give' && modeOf(x) === 'selffeed');
        // никто не стоит без дела: если кто-то ждёт клавиши — держим не дольше ~0,7 с, потом очередь дальше
        const shooting = HUMAN() && cur.fstate === 'hunt' && (cur.phase === 'shoot' || cur.phase === 'settle'); // колет — до выстрела не уходим из вкладки
        const limit = cur.sf && cur.sf.phase === 'grow' && modeOf(cur) === 'selffeed' ? (giverWaits ? 2500 : 15000) : shooting ? 2600 : othersWait ? (cur.fstate === 'hunt' ? 600 : 700) : 6000;
        const steerOnly = HUMAN() && !wantsKeys(cur) && cur.hm;
        const steerDone = steerOnly && now - focus.since > 250 && (cur.hm.settled || now - focus.since > 900);
        if (wants(cur) && !(steerDone && othersWait) && now - focus.since < limit) return; // держит, пока не закончит
        if (wants(cur)) cur.wantSince = now; // уступил — в конец очереди
        cur.lastFocusEnd = now;
        focus.id = null; focus.freeAt = now + (HUMAN() ? rnd(120, 300) : rnd(speedP().sw[0], speedP().sw[1])); // Ctrl+Tab / клик по вкладке
      }
      if (now < focus.freeAt) return; // переключение вкладки
      const cands = [...helpers.values()].filter(wants);
      if (!cands.length) return;
      const prio = (x) => (x.sf && x.sf.phase === 'give' && modeOf(x) === 'selffeed' ? 0 : 1); // селфид: влить готовое важнее, чем расти
      const kp = (x) => (wantsKeys(x) ? 0 : 1); // кому нужны клавиши — раньше тех, кому только подрулить
      cands.forEach((x) => { if (!x.wantSince || now - x.wantSince > 5000) x.wantSince = x.wantSince && now - x.wantSince <= 5000 ? x.wantSince : now; });
      if (HUMAN()) {
        // честная очередь «вкладок»: кто дольше не был в своей вкладке и чей курсор сильнее «не туда» — тот раньше
        const urg = (x) => Math.min(1, (x.hm && x.hm.err) || 0);
        const atVirus = (x) => x.fstate === 'hunt' && (x.phase === 'shoot' || x.phase === 'settle'); // стоит у вируса — расколоть важнее всего
        const sc = (x) => (now - (x.lastFocusEnd || 0)) + (wantsKeys(x) ? 350 : 0) + urg(x) * 900 + (prio(x) === 0 ? 2000 : 0) + (atVirus(x) ? 3000 : 0);
        cands.sort((a, b) => sc(b) - sc(a));
      } else cands.sort((a, b) => prio(a) - prio(b) || kp(a) - kp(b) || (a.wantSince || now) - (b.wantSince || now)); // кто раньше начал ждать
      focus = { id: cands[0].id, since: now, freeAt: 0 };
    }
    const handsHolderIndex = () => { const x = focus.id && helpers.get(focus.id); return x ? x.index : null; };

    // Очередь вливания: в одного хозяина вливает один помощник; следующий — через turnGapMs после конца серии.
    const turns = new Map(); // ownerNick -> { holder, nextFreeAt }
    function takeTurn(h, nick, now) {
      if (cfg.recordMode && cfg.splitStyle === 'sharp') return true; // рекорд с «все резкие» — без очереди
      const t = turns.get(nick) || { holder: null, nextFreeAt: 0 };
      turns.set(nick, t);
      if (t.holder === h.id) return true;
      const cur = t.holder && helpers.get(t.holder);
      const busy = cur && cur.session && cur.status === 'alive' && cur.fstate === 'burst' && now - (cur.stateAt || 0) < 4000;
      if (busy || now < t.nextFreeAt) return false;
      t.holder = h.id;
      return true;
    }
    function releaseTurn(h, nick, now) {
      const t = turns.get(nick);
      if (t && t.holder === h.id) { t.holder = null; t.nextFreeAt = now + cfg.turnGapMs * speedP().turn * rnd(0.7, 1.3); }
    }
    const turnHolderIndex = (nick) => { const t = turns.get(nick); const x = t && t.holder && helpers.get(t.holder); return x ? x.index : '?'; };
    /** Место в очереди: на подходе к хозяину, помощники разнесены по кругу, чтобы не толкаться. */
    function queueSpot(h, t2, cl, nick) {
      const ang = h.index * 1.57 + performance.now() / 6000;
      const rad = t2.r + cl.r + cfg.splitDistance * 1.3;
      return wobble(h, { x: t2.x + Math.cos(ang) * rad, y: t2.y + Math.sin(ang) * rad }, 60);
    }

    let coverPlan = new Map(); // guardId -> {p, who}
    let lastCmdAt = 0;
    function planCommander() {
      const now = performance.now();
      if (!cfg.cmd.on) { helpers.forEach((h) => { h.task = null; h.forcedPlan = null; }); coverPlan = new Map(); return; }
      if (now - lastCmdAt < 500) return;
      lastCmdAt = now;
      const live = [...helpers.values()].filter((h) => h.session && h.status === 'alive' && !h.session.active && !h.order && !(h.route && h.route.length) && h.ctr);
      const isLive = (h) => live.includes(h);
      for (const h of helpers.values()) {
        const t = h.task;
        if (!t) continue;
        const peer = t.peer && helpers.get(t.peer);
        if (now > t.until || !isLive(h) || (t.peer && (!peer || !isLive(peer)))) h.task = null;
      }
      const roleOf = (h) => (cfg.recordMode ? 'feed' : slotOf(h).role);
      const busy = (h) => !!h.task || h.fleeing || h.fstate === 'hunt' || h.fstate === 'burst' || !!h.forcedPlan;

      // 1. эстафета / курьер: дальний отдаёт массу помощнику, который ближе к тебе (или крупнее рядом)
      if (cfg.cmd.relay) {
        for (const H of live) {
          const r = roleOf(H);
          const carrying = r === 'feed' ? ['swim', 'zig', 'plan', 'shadow', 'escort', 'farm'].includes(H.fstate) : (r === 'farm' && H.farm && H.farm.state === 'give');
          if (busy(H) || !carrying) continue;
          const owner = targetCells(targetNickOf(H));
          if (!owner.length) continue;
          const O = centerOf(owner), dH = dist(H.ctr, O);
          if (dH < cfg.cmd.relayFar) continue;
          let best = null, bs = Infinity;
          for (const R of live) {
            if (R === H || busy(R) || targetNickOf(R) !== targetNickOf(H)) continue;
            const dR = dist(R.ctr, O), dHR = dist(H.ctr, R.ctr);
            const relay = dR < dH - 1500 && dHR + dR < dH * 1.3; // по пути к тебе, крюк ≤ 30%
            const courier = !relay && dR > cfg.cmd.relayFar && dHR < 1400 && R.mass > H.mass;
            if (!(relay || courier) || R.mass < H.mass * 0.6) continue;
            const sc = dHR + dR * 0.5;
            if (sc < bs) { bs = sc; best = { R, kind: relay ? 'эстафета' : 'курьер' }; }
          }
          if (best) {
            H.task = { type: 'pass', peer: best.R.id, kind: best.kind, until: now + 9000, stage: 'go' };
            best.R.task = { type: 'wait', peer: H.id, kind: best.kind, until: now + 3500 };
          }
        }
      }

      // 2. двойной укол: второй кормилец бьёт ту же часть другим вирусом с другой стороны
      if (cfg.cmd.doublePop && explodeOn()) {
        const huntersNow = liveHunters(null);
        const usedVirus = new Set(huntersNow.map((x) => x.plan.virusId));
        huntersNow.forEach((A) => {
          const partId = A.plan.partId;
          if (A.double) return;
          if (huntersNow.filter((x) => x.plan.partId === partId).length >= cfg.maxHuntersPerPart) return; // уже двое
          if ([...helpers.values()].some((x) => (x.forcedPlan && x.forcedPlan.partId === partId) || (x.double && x.plan && x.plan.partId === partId))) return;
          const part = targetCells(targetNickOf(A)).find((c) => c.id === partId);
          const vA = viruses().get(A.plan.virusId);
          if (!part || !vA) return;
          let best = null, bd = Infinity;
          for (const B of live) {
            if (B === A || busy(B) || roleOf(B) !== 'feed' || B.mass < cfg.explodeMinOwnMass || targetNickOf(B) !== targetNickOf(A)) continue;
            for (const v of viruses().values()) {
              if (v.id === vA.id || usedVirus.has(v.id)) continue;
              const gap = dist(v, part) - part.r - v.r;
              if (gap <= 0 || gap > cfg.virusSearchRadius * 0.6) continue;
              const a1 = Math.atan2(vA.y - part.y, vA.x - part.x), a2 = Math.atan2(v.y - part.y, v.x - part.x);
              let da = Math.abs(a1 - a2); if (da > Math.PI) da = Math.PI * 2 - da;
              if (da < Math.PI / 4) continue; // с той же стороны — смысла нет
              const d = dist(B.ctr, v);
              if (d < bd) { bd = d; best = { B, v }; }
            }
          }
          if (best) best.B.forcedPlan = { partId, virusId: best.v.id, hops: 0 };
        });
      }

      // 3. прикрытие: охранник встаёт между кормильцем (который колет/делится) и крупным врагом
      coverPlan = new Map();
      if (cfg.cmd.cover && !cfg.recordMode) {
        const guards = live.filter((g) => roleOf(g) === 'guard' && !guardPlan.has(g.id));
        const feeders = live.filter((f) => roleOf(f) === 'feed' && (f.fstate === 'hunt' || f.fstate === 'burst' || (f.task && f.task.type === 'pass')));
        for (const F of feeders) {
          if (!guards.length) break;
          let E = null, ed = Infinity;
          for (const e of world.others) {
            if (isFriend(F, e) || e.mass < F.mass * 1.25) continue;
            const d = dist(e, F.ctr) - e.r;
            if (d < 1500 && d < ed) { ed = d; E = e; }
          }
          if (!E) continue;
          let gi = -1, gd = 6000;
          guards.forEach((g, i) => { const d = dist(g.ctr, F.ctr); if (d < gd) { gd = d; gi = i; } });
          if (gi < 0) continue;
          const G = guards.splice(gi, 1)[0];
          const fr = Math.sqrt(F.mass * 100), gr = Math.sqrt(G.mass * 100);
          const ux = (E.x - F.ctr.x) / (dist(E, F.ctr) || 1), uy = (E.y - F.ctr.y) / (dist(E, F.ctr) || 1);
          coverPlan.set(G.id, { p: { x: F.ctr.x + ux * (fr + gr + 40), y: F.ctr.y + uy * (fr + gr + 40) }, who: F.index });
        }
      }

      // 4. очередь фермеров: двое несут массу одному и тому же — младший ждёт
      const givers = live.filter((h) => roleOf(h) === 'farm' && h.farm && h.farm.state === 'give' && !h.task);
      for (let i = 0; i < givers.length; i++) {
        for (let j = i + 1; j < givers.length; j++) {
          const a = givers[i], b = givers[j];
          if (a.task || b.task || dist(a.ctr, b.ctr) > 1500) continue;
          const later = a.mass < b.mass ? a : b, first = later === a ? b : a;
          later.task = { type: 'queue', peer: first.id, until: now + 4000 };
        }
      }
    }

    /** Выполнить задачу командира. true — помощник занят задачей в этом тике. */
    function runTask(h, me, big, myMass, now, move) {
      const t = h.task;
      if (t.type === 'queue') return false; // ждёт внутри фермера
      const peer = helpers.get(t.peer);
      if (!peer || !peer.me || !peer.me.length) { h.task = null; return false; }
      let pb = peer.me[0];
      for (const c of peer.me) if (c.r > pb.r) pb = c;
      if (t.type === 'wait') {
        // стоит и ждёт, пока к нему доплывёт тот, кто отдаёт массу (еду рядом подбирает)
        const food = foodNear(h.ctr, 500);
        move(food && !unsafePoint(h, food, big.mass) ? food : wobble(h, h.ctr, 60));
        h.mode = `ждёт П${peer.index} (${t.kind})`;
        return true;
      }
      if (t.type === 'pass') {
        let edge = Infinity;
        for (const c of me) edge = Math.min(edge, dist(c, pb) - c.r - pb.r);
        if (t.stage === 'go') {
          if (edge > cfg.splitDistance) { move(pb); h.mode = `${t.kind} → П${peer.index}`; return true; }
          t.stage = 'burst'; t.left = Math.max(2, Math.min(6, rndInt(2, 4) + (h.temper === 'sharp' ? 2 : 0)));
        }
        if (t.stage === 'burst') {
          move(pb);
          wantHands(h, now);
          if (!hasHands(h)) { h.mode = `${t.kind}: у П${peer.index} — ждёт пробел`; return true; }
          if (t.left > 0 && now - h.lastSplit >= splitGap(h)) { h.lastSplit = now; t.left--; h.session.net.sendSplit(); }
          if (t.left <= 0) t.stage = 'swim';
          h.mode = `${t.kind}: делится в П${peer.index}`;
          return true;
        }
        move(pb); h.mode = `${t.kind}: вливается в П${peer.index}`;
        return true;
      }
      return false;
    }

    /**
     * Точный укол. Стреляет только когда: помощник, вирус и часть на одной линии (± alignDeg),
     * помощник почти стоит, куски собраны на линии, вирус в зоне долёта W. Целится в сам вирус.
     * Промахи (W ушла, а вирус не потяжелел) — подходит ближе и поправляет прицел.
     * true — помощник занят уколом в этом тике.
     */
    function shootVirus(h, me, cl, part, virus, now, move) {
      const hop = h.plan.hops ? ' (перекид ' + h.plan.hops + ')' : '';
      const tag2 = h.double ? ' · двойной' : '';
      // линия: от части через вирус дальше — там стоим
      const gapAdj = Math.max(-cfg.virusGap + 60, -(h.missed || 0) * 35); // после промахов — ближе, но не впритык (не наткнуться на вирус)
      const fan = h.plan.style === 'fan';
      const k = virus.r + cl.r + cfg.virusGap + gapAdj + (fan ? 220 : 0); // веером — чуть дальше: кусков больше, им нужен запас
      const dx = virus.x - part.x, dy = virus.y - part.y, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const p = { x: virus.x + ux * k, y: virus.y + uy * k };
      const rage = !!h.plan.rage;
      const tol = rage ? Math.max(cfg.standTolerance * 2.5, cl.r * 0.9) : Math.max(cfg.standTolerance * 1.3, cl.r * 0.45);
      const off = dist(cl, p);
      // угол между «помощник → вирус» и «вирус → часть»
      const ax = virus.x - cl.x, ay = virus.y - cl.y, al = Math.hypot(ax, ay) || 1;
      const cos = (ax / al) * (-ux) + (ay / al) * (-uy);
      const angle = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
      if (h.phase === 'go' && off <= tol) { h.phase = 'settle'; h.settleAt = now; }
      if (h.phase !== 'go' && (off > tol * 4 || angle > cfg.alignDeg * 3)) h.phase = 'go'; // запас — не дёргается, когда ты двигаешься
      if (h.phase === 'go') {
        let big = 0; for (const c of me) big = Math.max(big, c.mass);
        const wp = detour(h, cl, p, cl.r, big, -1);
        // по дороге — пробел-другой вперёд, как человек (только если путь прямой и вирус далеко)
        const far = dist(cl, p) - cl.r;
        if (h.plan.travelSplits > 0 && wp === p && far > (rage ? 1600 : 2600) && me.length <= 2 && cl.mass >= 1200 && now - (h.lastSplit || 0) > (rage ? 250 : 700)) {
          wantHands(h, now);
          if (hasHands(h)) { move(p); h.session.net.sendSplit(); h.lastSplit = now; h.plan.travelSplits--; releaseHands(h, now); h.mode = `→ к вирусу · пробел вперёд${hop}`; return true; }
        }
        move(wp); h.mode = `→ к вирусу${hop}${tag2}${me.length > 1 ? ' · ' + me.length + ' ч.' : ''}`; return true;
      }
      // доводка: стоим в точке, ждём остановки и выравнивания; куски — на линии
      let onLane = 0, total = 0;
      for (const c of me) {
        total += c.mass;
        const vx = virus.x - c.x, vy = virus.y - c.y;
        const along = vx * (-ux) + vy * (-uy); // вирус впереди куска по линии
        const across = Math.abs(vx * (-uy) - vy * (-ux));
        if (along > 0 && across < virus.r * 1.1) onLane += c.mass;
      }
      const laneOk = me.length === 1 || onLane / total >= 0.6;
      const still = (h.speed || 0) < cfg.stillSpeed;
      const waited = now - (h.settleAt || now);
      if (h.phase === 'settle' && fan && h.plan.fanDone < h.plan.fanSplits && (angle <= cfg.alignDeg * 2.5 || waited > (rage ? 150 : 1500))) {
        // веер: пробел поперёк линии — куски встают рядом друг с другом за вирусом
        wantHands(h, now);
        if (!hasHands(h)) { move(p); h.mode = `у вируса — ждёт клавиши (веер)${hop}`; return true; }
        if (now - (h.lastSplit || 0) > (rage ? 70 : 260)) {
          const side = h.plan.fanDone % 2 === 0 ? 1 : -1;
          let bigP0 = me[0]; for (const c of me) if (c.mass > bigP0.mass) bigP0 = c;
          move({ x: bigP0.x + (-uy) * side * 500, y: bigP0.y + ux * side * 500 });
          h.session.net.sendSplit(); h.lastSplit = now; h.plan.fanDone++;
          // куски на этих серверах слипаются почти сразу — бьём W из всех сразу после последнего пробела
          if (h.plan.fanDone >= h.plan.fanSplits) { h.phase = 'shoot'; h.fanShootUntil = now + (rage ? 4000 : 900); }
        }
        h.mode = `распробеливается веером у вируса${hop}`;
        return true;
      }
      if (h.phase === 'settle') {
        move(p);
        const fanReady = !fan || h.plan.fanDone >= h.plan.fanSplits;
        if (fanReady && ((still && angle <= cfg.alignDeg && (laneOk || fan)) || waited > (rage ? 250 : 500) || angle <= cfg.alignDeg * 2)) h.phase = 'shoot'; // быстро: не ждём полной остановки
        else { h.mode = !laneOk ? 'собирается в линию' : angle > cfg.alignDeg ? 'выравнивается' : 'тормозит перед уколом'; return true; }
      }
      // выстрел: курсор в сам вирус (W из куска летит в вирус, вирус — дальше в часть)
      // Курсор: если куски крупнее вируса (наткнутся — взорвутся) — чуть впереди самого крупного куска
      // по линии на вирус: направление выстрела то же, а клетка стоит. Мелкие куски вирус не взорвёт —
      // им курсор прямо в вирус, чтобы все выстрелы летели в него.
      let bigP = me[0];
      for (const c of me) if (c.mass > bigP.mass) bigP = c;
      if (fan && me.length > 1) {
        // веер: курсор прямо за вирусом — W из всех кусков летят в него; кто подполз впритык — отводим
        let tooClose = false;
        for (const c of me) if (dist(c, virus) < virus.r + c.r + 45 && c.mass > virus.mass * 1.2) tooClose = true;
        if (tooClose) { move(p); h.mode = `веер: отходит от вируса${hop}`; return true; }
        move({ x: virus.x + (-ux) * 40, y: virus.y + (-uy) * 40 });
      } else if (bigP.mass > virus.mass * 1.2) {
        const bx = virus.x - bigP.x, by = virus.y - bigP.y, bl = Math.hypot(bx, by) || 1;
        move({ x: bigP.x + (bx / bl) * 60, y: bigP.y + (by / bl) * 60 });
      } else {
        move({ x: virus.x + (-ux) * 30, y: virus.y + (-uy) * 30 });
      }
      h.vMax = Math.max(h.vMax, virus.mass);
      wantHands(h, now);
      if (!hasHands(h)) { const who = handsHolderIndex(); h.mode = `у вируса — ждёт клавиши${who ? ' (занято П' + who + ')' : ''}${hop}`; return true; }
      const fanBurst = fan && now < (h.fanShootUntil || 0); // веер: частые W, пока куски не слиплись
      if (now - h.lastEject >= (fanBurst ? 45 : cfg.ejectIntervalMs * rnd(0.85, 1.25))) {
        // промах: 4 выстрела подряд, а вирус не потяжелел — подойти ближе и перецелиться
        // «живые руки»: W уходит как зажатая клавиша (не каждый наш вызов) — промах считаем по времени: 1,6 с W, а вирус не рос
        if (!h.vGainAt || h.shotsSinceGain === 0) h.vGainAt = h.vGainAt && h.shotsSinceGain ? h.vGainAt : now;
        const missNow = HUMAN() ? now - h.vGainAt > 1600 && virus.mass <= (h.lastVirusMass || 0) : h.shotsSinceGain >= (rage ? 9 : 4) && virus.mass <= (h.lastVirusMass || 0);
        if (missNow) {
          h.missed = (h.missed || 0) + 1; h.shotsSinceGain = 0; h.vGainAt = 0; h.phase = 'go';
          h.mode = `мимо — поправляет прицел${hop}`;
          return true;
        }
        if (virus.mass > (h.lastVirusMass || 0)) { h.shotsSinceGain = 0; h.vGainAt = now; if (h.lastVirusMass) h.huntDeadline = Math.max(h.huntDeadline || 0, now + 5000); }
        h.lastVirusMass = virus.mass;
        h.lastEject = now; h.ejects++; h.shotsSinceGain = (h.shotsSinceGain || 0) + 1;
        h.session.net.sendEject();
      }
      const base = 100, step = 12.4; // замерено на megasplit5k1
      const done = Math.max(0, Math.min(cfg.virusFeeds, Math.round((virus.mass - base) / step)));
      h.mode = `колет ${done}/${cfg.virusFeeds}${hop}${tag2}${h.missed ? ' · поправка ' + h.missed : ''}`;
      return true;
    }

    function foodNear(center, radius) {
      let best = null, bd = Infinity;
      for (const fp of world.food) {
        const d = dist(fp, center);
        if (d < radius && d < bd) { bd = d; best = fp; }
      }
      return best;
    }

    /** Лёгкое покачивание, чтобы помощник не ехал по линейке. */
    function wobble(h, p, amp) {
      if (!cfg.alive) return p;
      const t = performance.now() / 1000 + h.index * 1.7;
      return { x: p.x + Math.sin(t * 0.9) * amp + Math.sin(t * 2.3) * amp * 0.3, y: p.y + Math.cos(t * 0.7) * amp + Math.sin(t * 1.9) * amp * 0.3 };
    }

    // ---------- ручные приказы ----------
    function mouseWorld() {
      const s = PD.activeSession;
      return s && s.ui && s.ui.getMouseAim ? s.ui.getMouseAim() : null;
    }
    /** Приказ помощнику: лететь в точку (или к хозяину) и делиться туда. */
    function order(index, kind) {
      const list = index ? [helpers.get(HELPER_BASE_ID + index)] : [...helpers.values()];
      const p = kind === 'cursor' ? mouseWorld() : null;
      for (const h of list) {
        if (!h || !h.session || h.status !== 'alive') continue;
        h.order = { kind, x: p ? p.x : 0, y: p ? p.y : 0, until: performance.now() + cfg.orderMs };
      }
    }

    const ownerW = { last: 0 };
    setInterval(() => {
      syncHelperCount();
      // нет живых помощников — мир не сканируем вообще
      if ([...helpers.values()].some((h) => h.session && h.ready)) {
        try { refreshProtected(); buildWorld(); } catch (e) { console.warn('[pdmb] снимок мира', e); }
        planGuards();
        try { planCommander(); } catch (e) { console.warn('[pdmb] командир', e); }
        updateFocus(performance.now());
      }
      // селфид: авто-W тебе (главное окно), пока ты жив и не печатаешь
      if (cfg.enabled && cfg.sfOn && cfg.sfOwnerW) {
        const pn = PD.primary && PD.primary.net, now2 = performance.now();
        if (pn && pn.isOpen && pn.isOpen() && ownedCells(PD.primary.app).length && !typing() && now2 - (ownerW.last || 0) >= cfg.sfOwnerWMs) { ownerW.last = now2; pn.sendEject(); }
      }
      helpers.forEach((h) => {
        try { tickHelper(h); } catch (e) { h.status = 'error'; h.note = String(e && e.message || e); console.warn('[pdmb]', e); }
      });
      renderStatus();
    }, 40);

    /** Человек печатает текст? (галочки и кнопки не считаются — иначе после клика по панели клавиши «залипают») */
    const typing = () => {
      const t = document.activeElement;
      if (!t) return false;
      if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
      // поле выбора клавиши в нашей панели (readonly) — тоже «печатает», горячие клавиши не трогаем
      if (t.tagName === 'INPUT' && t.readOnly && t.dataset && /Key$/.test(t.dataset.k || '')) return true;
      if (t.tagName === 'INPUT') return !['checkbox', 'radio', 'button', 'submit', 'range', 'color'].includes(t.type) && !t.readOnly;
      return false;
    };

    // ---------- переключение окон ----------
    function cycle() {
      const live = [...helpers.values()].filter((h) => h.session).map((h) => h.id).sort((a, b) => a - b);
      const order = [1, ...(PD.sessions.has(2) ? [2] : []), ...live];
      if (order.length < 2) return;
      const cur = PD.activeSession ? PD.activeSession.id : 1;
      PD.selectSession(order[(order.indexOf(cur) + 1) % order.length]);
    }
    window.addEventListener('keydown', (e) => {
      // Alt+1..4 — помощник N делится в курсор; Alt+0 — все
      if (e.altKey && !e.repeat && /^Digit[0-4]$/.test(e.code)) {
        if (typing()) return;
        e.preventDefault();
        e.stopPropagation();
        order(Number(e.code.slice(5)), 'cursor');
        return;
      }
      if (e.code !== cfg.switchKey || e.repeat) return;
      if (typing()) return;
      e.preventDefault();
      e.stopPropagation();
      cycle();
    }, true);

    // ---------- режим карты ----------
    let selected = new Set(); // индексы 1..4
    const activeApp = () => (PD.activeSession && PD.activeSession.app) || PD.primary.app;
    function toWorld(sx, sy) { return activeApp().screenToWorld(sx, sy); }
    function toScreen(wx, wy) {
      const app = activeApp();
      const vp = app.worldViewport;
      if (vp && vp.toScreen) { try { app._syncViewportTransform && app._syncViewportTransform(); const p = vp.toScreen(wx, wy); return { x: p.x, y: p.y }; } catch {} }
      const w = (app.viewport && app.viewport.width) || innerWidth, hh = (app.viewport && app.viewport.height) || innerHeight;
      const cam = app.camera || { x: 0, y: 0, s: 1 };
      return { x: (wx - cam.x) * cam.s + w / 2, y: (wy - cam.y) * cam.s + hh / 2 };
    }
    const helperCenter = (h) => {
      if (!h || !h.session) return null;
      const me = ownedCells(h.session.app);
      if (!me.length) return null;
      let x = 0, y = 0, m = 0, r = 0;
      for (const c of me) { x += c.x * c.mass; y += c.y * c.mass; m += c.mass; r = Math.max(r, c.r); }
      return { x: x / m, y: y / m, r, cells: me };
    };
    /** Клик попал в клетку помощника? Вернуть его номер. */
    function helperAt(w) {
      for (const h of helpers.values()) {
        const hc = helperCenter(h);
        if (hc && hc.cells.some((c) => dist(c, w) <= c.r)) return h.index;
      }
      return 0;
    }
    function setMapMode(on) {
      cfg.mapMode = on; saveCfg();
      if (on && !selected.size) { const first = [...helpers.values()].filter((h) => h.session).map((h) => h.index).sort()[0]; if (first) selected = new Set([first]); }
      if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur();
      renderMapButtons();
    }
    function select(index, add) {
      if (index === 0) { selected = new Set([...helpers.values()].filter((h) => h.session).map((h) => h.index)); }
      else if (add) { selected.has(index) ? selected.delete(index) : selected.add(index); }
      else selected = new Set([index]);
      renderMapButtons();
    }
    function setRoute(point, append) {
      for (const i of selected) {
        const h = helpers.get(HELPER_BASE_ID + i);
        if (!h) continue;
        if (append && h.route) h.route.push(point); else h.route = [point];
      }
    }
    function clearRoute() {
      for (const i of selected) { const h = helpers.get(HELPER_BASE_ID + i); if (h) h.route = null; }
    }
    // Поле — всё, кроме нашей панели и кнопок/полей/окон интерфейса игры (поверх поля лежат прозрачные слои).
    const isGameTarget = (t) => !!t && t.nodeType === 1 && !root.contains(t) &&
      !t.closest('button, a, input, textarea, select, label, [role="button"], [role="dialog"], [role="menu"], [contenteditable], [data-pd-chat-voice-control]');

    // Клики по полю в режиме карты — наши, игре их не отдаём (и pointer-, и mouse-события).
    let lastDown = { t: 0, x: -1, y: -1 };
    const onDown = (e) => {
      if (!cfg.mapMode || !isGameTarget(e.target)) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      const now = performance.now();
      // pointerdown и mousedown от одного и того же клика — обрабатываем один раз
      if (now - lastDown.t < 300 && e.clientX === lastDown.x && e.clientY === lastDown.y && e.type === 'mousedown') return;
      lastDown = { t: now, x: e.clientX, y: e.clientY };
      const w = toWorld(e.clientX, e.clientY);
      if (e.button === 2) { clearRoute(); return; }
      if (e.button !== 0) return;
      const hit = helperAt(w);
      if (hit) { select(hit, e.ctrlKey); return; } // клик по помощнику — выбрать (Ctrl — добавить)
      if (!selected.size) { flash('Сначала выбери помощника: 1–4 или клик по нему'); return; }
      setRoute({ x: w.x, y: w.y }, e.shiftKey);
      flash(`Точка для ${[...selected].sort().map((i) => 'П' + i).join(', ')}${e.shiftKey ? ' (добавлена в маршрут)' : ''}`);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('mousedown', onDown, true);
    for (const type of ['pointerup', 'mouseup', 'click', 'contextmenu']) {
      window.addEventListener(type, (e) => {
        if (!cfg.mapMode || !isGameTarget(e.target)) return;
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      }, true);
    }
    // E/Q вне режима карты — только если включено «E/Q всегда»; иначе клавиши остаются игре
    const mapActionsEverywhere = () => !!cfg.keysAlways;
    /** E / Q: выбранные помощники делятся / стреляют массой в сторону курсора. */
    let lastMouse = { x: innerWidth / 2, y: innerHeight / 2 };
    window.addEventListener('mousemove', (e) => { lastMouse = { x: e.clientX, y: e.clientY }; }, true);
    function helperAction(kind) {
      const w = toWorld(lastMouse.x, lastMouse.y);
      let n = 0;
      // никто не выбран — команда всем помощникам
      const who = selected.size ? [...selected] : [...helpers.values()].filter((h) => h.session).map((h) => h.index);
      for (const i of who) {
        const h = helpers.get(HELPER_BASE_ID + i);
        if (!h || !h.session || !h.session.net.isOpen()) continue;
        h.session.net.sendMouseMove(Math.floor(w.x), Math.floor(w.y)); // сначала направление, потом действие
        if (kind === 'split') h.session.net.sendSplit(); else h.session.net.sendEject();
        h.manualUntil = performance.now() + 350; // мозг не перебивает направление сразу после нажатия
        n++;
      }
      flash(n ? `${kind === 'split' ? 'Пробел' : 'W'} → ${who.sort().map((i) => 'П' + i).join(', ')}` : 'Помощники не в игре — некому делиться');
    }

    window.addEventListener('keydown', (e) => {
      if (typing()) return;
      if ((e.code === cfg.splitKey || e.code === cfg.ejectKey) && !e.altKey && !e.ctrlKey && !e.metaKey &&
          [...helpers.values()].some((h) => h.session && h.status === 'alive')) {
        if (!cfg.mapMode && !mapActionsEverywhere()) return;
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        helperAction(e.code === cfg.splitKey ? 'split' : 'eject');
        return;
      }
      if (e.code === cfg.mapKey && !e.repeat && !e.altKey && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); setMapMode(!cfg.mapMode); return; }
      if (!cfg.mapMode || e.altKey) return;
      if (/^Digit[0-4]$/.test(e.code)) { e.preventDefault(); e.stopPropagation(); select(Number(e.code.slice(5)), e.ctrlKey); return; }
      if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); clearRoute(); }
    }, true);

    let flashText = '', flashUntil = 0;
    const flash = (t) => { flashText = t; flashUntil = performance.now() + 1800; };

    // Оверлей: «+» на точках, линии от помощника по маршруту, кольца у выбранных.
    const overlay = document.createElement('canvas');
    overlay.id = 'pdmb-overlay';
    Object.assign(overlay.style, { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '60' });
    document.body.appendChild(overlay);
    const octx = overlay.getContext('2d');
    function drawOverlay() {
      requestAnimationFrame(drawOverlay);
      try { drawOverlayFrame(); } catch (e) { /* рисование не должно ломать игру */ }
    }
    function drawOverlayFrame() {
      const dpr = devicePixelRatio || 1;
      const W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr);
      if (overlay.width !== W || overlay.height !== H) { overlay.width = W; overlay.height = H; }
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, W, H);
      const anyRoute = [...helpers.values()].some((h) => h.route && h.route.length);
      const flashing = performance.now() < flashUntil;
      if (!cfg.mapMode && !anyRoute && !flashing) return;
      if (!cfg.mapMode && flashing) {
        octx.setTransform(dpr, 0, 0, dpr, 0, 0);
        octx.font = 'bold 13px system-ui,sans-serif'; octx.textAlign = 'center';
        octx.fillStyle = 'rgba(14,20,34,.85)'; octx.fillRect(innerWidth / 2 - 150, 8, 300, 26);
        octx.fillStyle = '#e8eef7'; octx.fillText(flashText, innerWidth / 2, 26); octx.textAlign = 'start';
        if (!anyRoute) return;
      }
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.lineWidth = 2;
      octx.font = 'bold 13px system-ui,sans-serif';
      helpers.forEach((h) => {
        const col = COLORS[h.index - 1];
        const hc = helperCenter(h);
        const pts = (h.route || []).map((p) => toScreen(p.x, p.y));
        octx.strokeStyle = col; octx.fillStyle = col;
        if (hc && pts.length) {
          const a = toScreen(hc.x, hc.y);
          octx.globalAlpha = 0.7; octx.setLineDash([8, 6]);
          octx.beginPath(); octx.moveTo(a.x, a.y);
          for (const p of pts) octx.lineTo(p.x, p.y);
          octx.stroke(); octx.setLineDash([]); octx.globalAlpha = 1;
        }
        pts.forEach((p, k) => {
          octx.beginPath(); octx.moveTo(p.x - 9, p.y); octx.lineTo(p.x + 9, p.y); octx.moveTo(p.x, p.y - 9); octx.lineTo(p.x, p.y + 9); octx.stroke();
          if (pts.length > 1) octx.fillText(String(k + 1), p.x + 6, p.y - 6);
        });
        if (cfg.mapMode && hc) {
          const a = toScreen(hc.x, hc.y);
          const sc = activeApp().camera ? activeApp().camera.s || 1 : 1;
          const rr = Math.max(14, hc.r * sc + 6);
          octx.lineWidth = selected.has(h.index) ? 4 : 2;
          octx.globalAlpha = selected.has(h.index) ? 1 : 0.5;
          octx.beginPath(); octx.arc(a.x, a.y, rr, 0, Math.PI * 2); octx.stroke();
          octx.globalAlpha = 1; octx.lineWidth = 2;
          octx.fillText('П' + h.index, a.x - 10, a.y - rr - 6);
        }
      });
      if (cfg.mapMode) {
        const sel = [...selected].sort();
        const line1 = 'РЕЖИМ КАРТЫ · выбран: ' + (sel.length ? sel.map((i) => 'П' + i).join(', ') : 'никто (нажми 1–4)');
        const line2 = performance.now() < flashUntil ? flashText : `клик — точка · Shift+клик — маршрут · ${keyName(cfg.splitKey)} — пробел · ${keyName(cfg.ejectKey)} — W · ПКМ/Esc — отмена · ${keyName(cfg.mapKey)} — выход`;
        octx.font = 'bold 14px system-ui,sans-serif';
        const tw = (t) => { try { return octx.measureText(t).width || t.length * 7; } catch { return t.length * 7; } };
        const wdt = Math.max(tw(line1), tw(line2)) + 28;
        octx.fillStyle = 'rgba(14,20,34,.9)'; octx.fillRect(innerWidth / 2 - wdt / 2, 8, wdt, 46);
        octx.strokeStyle = sel.length ? COLORS[sel[0] - 1] : '#ffb347'; octx.lineWidth = 2; octx.strokeRect(innerWidth / 2 - wdt / 2, 8, wdt, 46);
        octx.fillStyle = '#e8eef7'; octx.textAlign = 'center';
        octx.fillText(line1, innerWidth / 2, 27);
        octx.font = '12px system-ui,sans-serif'; octx.fillStyle = '#b9c7dd';
        octx.fillText(line2, innerWidth / 2, 46);
        octx.textAlign = 'start';
      }
    }
    requestAnimationFrame(drawOverlay);

    // ---------- панель ----------
    // Три вкладки: «Помощники» (всё, что нужно в игре), «Настройки» (редко), «Клавиши».
    const STATUS = { connecting: 'подключается', spawning: 'спавнится', alive: 'в игре', dead: 'мёртв — ждёт рестарт', disconnected: 'нет связи', rejected: 'отклонён', error: 'ошибка', off: 'выключен', parked: 'остановлен — в наблюдении' };
    const ROLES = [['feed', 'Кормит', 'Колет твои части вирусом и отдаёт массу делением'], ['guard', 'Охрана', 'Кружит рядом, закрывает от крупных, собирает еду'], ['farm', 'Фермер', 'Сам ест еду до 2–3к и несёт тебе или соклану']];
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const root = document.createElement('div');
    root.id = 'pdmb';
    root.innerHTML = `
<style>
#pdmb{position:fixed;right:8px;bottom:60px;z-index:99999;font:12px/1.35 system-ui,sans-serif;color:#e8eef7;user-select:none}
#pdmb *{box-sizing:border-box}
#pdmb .box{background:rgba(13,19,32,.95);border:1px solid #2a3854;border-radius:10px;width:300px;max-height:82vh;overflow:auto;box-shadow:0 6px 24px rgba(0,0,0,.45)}
#pdmb .hd{display:flex;align-items:center;gap:6px;padding:7px 9px;cursor:move;border-bottom:1px solid #22304a}
#pdmb .hd .ttl{flex:1;font-weight:700;font-size:13px}
#pdmb .hd small{opacity:.55;font-weight:400}
#pdmb .hd button{background:#1b2742;color:#e8eef7;border:0;border-radius:5px;width:24px;height:22px;cursor:pointer}
#pdmb .dots{display:flex;gap:3px}
#pdmb .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#4a5570;flex:none}
#pdmb .dot.alive{background:#3ddc84}#pdmb .dot.dead{background:#ff6b6b}#pdmb .dot.rejected,#pdmb .dot.error{background:#ffb347}#pdmb .dot.connecting,#pdmb .dot.spawning,#pdmb .dot.disconnected{background:#7fd3ff}
#pdmb.min .bd{display:none}#pdmb.min .box{width:auto}
#pdmb .bd{padding:8px 9px}
#pdmb .tabs{display:flex;background:#0a101c;border-radius:7px;padding:2px;margin-bottom:8px}
#pdmb .tabs button{flex:1;background:none;border:0;color:#8fa3c4;padding:5px 0;border-radius:5px;cursor:pointer;font:inherit}
#pdmb .tabs button.on{background:#22304a;color:#fff;font-weight:700}
#pdmb .tabs button{font-size:12.5px;padding:5px 2px}
#pdmb [data-pane]{display:none}#pdmb [data-pane].on{display:block}
#pdmb .power{width:100%;border:0;border-radius:7px;padding:8px;font:700 13px system-ui,sans-serif;cursor:pointer;background:#3ddc84;color:#08120c}
#pdmb .power.stop{background:#3a1f26;color:#ff9b9b;border:1px solid #6b2b36}
#pdmb .me{display:flex;justify-content:space-between;color:#8fa3c4;margin:7px 2px 4px}
#pdmb .me b{color:#e8eef7}
#pdmb .card{background:#111a2c;border:1px solid #22304a;border-radius:8px;padding:6px 7px;margin:5px 0}
#pdmb .card.off{opacity:.45}
#pdmb .card.act{border-color:#7fd3ff}
#pdmb .card .top{display:flex;align-items:center;gap:5px}
#pdmb .card .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#pdmb .card .name i{color:#6f81a3;font-style:normal}
#pdmb .card .st{color:#9fb0cc;font-size:11px;margin:2px 0 5px 13px;min-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pdmb .card .st.bad{color:#ffb347}
#pdmb .ic{background:#1b2742;border:0;color:#cdd8ea;border-radius:5px;width:24px;height:22px;cursor:pointer;font-size:12px;padding:0}
#pdmb .ic:hover{background:#26375c}
#pdmb .ic.lit{background:#2b4d3a;color:#bff5d2}
#pdmb .seg{display:flex;gap:3px}
#pdmb .seg button{flex:1;background:#0b1120;border:1px solid #22304a;color:#9fb0cc;border-radius:5px;padding:3px 0;cursor:pointer;font:inherit}
#pdmb .seg button.on{background:#1f3b63;border-color:#4aa3ff;color:#fff;font-weight:700}
#pdmb .chat{display:none;gap:4px;margin-top:5px;align-items:center}
#pdmb .chat.open{display:flex}
#pdmb .chat input{flex:1;min-width:0}
#pdmb .chat .ok{width:12px;color:#3ddc84}
#pdmb .row2{display:flex;gap:5px;margin-top:6px}
#pdmb .btn{flex:1;background:#1b2742;border:1px solid #2a3854;color:#e8eef7;border-radius:7px;padding:6px 4px;cursor:pointer;font:inherit}
#pdmb .btn.on{background:#1f3b63;border-color:#4aa3ff}
#pdmb .btn.rec{width:100%;margin-top:5px}
#pdmb .btn.rec.on{background:#4a3b12;border-color:#ffb02e;color:#ffd27a;font-weight:700}
#pdmb kbd{background:#0a101c;border:1px solid #2a3854;border-radius:3px;padding:0 3px;font-size:10px;color:#9fb0cc}
#pdmb .mapbtns{display:none;gap:4px;margin-top:5px}
#pdmb .mapbtns.show{display:flex}
#pdmb .mapbtns button{flex:1;border:2px solid transparent;border-radius:6px;padding:3px 0;font-weight:700;cursor:pointer;color:#0b1120}
#pdmb .mapbtns button.sel{border-color:#fff;box-shadow:0 0 0 1px #000 inset}
#pdmb .mapbtns button.all{background:#c9d3e3}
#pdmb .grp{background:#111a2c;border:1px solid #22304a;border-radius:8px;padding:6px 8px;margin:6px 0}
#pdmb .grp h4{margin:0 0 4px;font-size:11px;color:#7fd3ff;text-transform:uppercase;letter-spacing:.04em}
#pdmb label{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:4px 0}
#pdmb label .two{display:flex;gap:4px;align-items:center}
#pdmb input[type=text],#pdmb input[type=number],#pdmb input[type=password]{width:96px;background:#0b1120;color:#e8eef7;border:1px solid #2a3854;border-radius:5px;padding:3px 5px;user-select:text;font:inherit}
#pdmb .two input{width:66px}
#pdmb select{width:110px;background:#0b1120;color:#e8eef7;border:1px solid #2a3854;border-radius:5px;padding:3px 4px;font:inherit}
#pdmb input::placeholder{color:#5f7090}
#pdmb .hint{color:#8fa3c4;font-size:11px;line-height:1.5}
#pdmb .keys td{padding:2px 4px;vertical-align:top}#pdmb .keys td:first-child{white-space:nowrap}
</style>
<div class="box">
  <div class="hd"><span class="ttl">Мультибокс+ <small>v${VERSION}</small></span><span class="dots" data-dots></span><button data-min title="Свернуть/развернуть">—</button></div>
  <div class="bd">
    <div class="tabs"><button data-tab="main">Помощники</button><button data-tab="set">Настройки</button><button data-tab="keys">Клавиши</button><button data-tab="sf">Селфид</button></div>

    <section data-pane="main">
      <button class="power" data-power></button>
      <div class="me"><span>Ты</span><b data-main>—</b></div>
      <div data-cards></div>
      <div class="row2">
        <button class="btn" data-map title="Выбирать помощников и ставить им точки кликом">🗺 Карта <kbd data-mapkey>M</kbd></button>
        <button class="btn" data-setup title="Ники, пароли, ЛК и кому помогать">✎ Ники и ЛК</button>
      </div>
      <button class="btn rec" data-rec title="Режим рекорда: все помощники только кормят и сразу делятся в тебя — всё в одну трубу">🏆 Режим рекорда</button>
      <div class="mapbtns" data-mapbtns></div>
    </section>

    <section data-pane="set">
      <div class="grp"><h4>Кому помогать</h4>
        <label title="Ник игрока, которому все помощники отдают массу. Пусто = тебе.">Кому массу <input type="text" maxlength="15" placeholder="пусто = мне" data-k="defaultTarget"></label>
        <label title="Свои — у кого этот знак в нике (плюс ты и те, кому отдаём массу). Остальные — враги.">Знак клана <input type="text" maxlength="8" data-k="clanTag"></label>
      </div>
      <div class="grp"><h4>Кормилец</h4>
        <label>Колоть части вирусом <input type="checkbox" data-k="explode"></label>
        <label title="Колоть только части с такой массой">Масса части <span class="two"><input type="number" step="500" data-k="explodeMinMass">–<input type="number" step="500" data-k="explodeMaxMass"></span></label>
        <label title="Сколько примерно пробелов в серии (резкие делают больше, спокойные меньше)">Пробелов в серии ≈ <input type="number" min="1" max="10" data-k="burstSplits"></label>
        <label title="Пробел (и W для укола) жмёт один помощник за раз: следующий ждёт, пока освободится. Выкл — все жмут одновременно">Один пробел на всех <input type="checkbox" data-k="human"></label>
        <label title="Каждая серия — в другую твою часть, у разных помощников разные части">Раскидывать по частям <input type="checkbox" data-k="spreadParts"></label>
        <label title="Охранник отдаёт лишнюю массу через W">Охранник подкармливает W <input type="checkbox" data-k="guardGiveW"></label>
        <label title="Резкие — пробелы в 2–3 раза чаще и больше; спокойные — реже. Вперемешку — у каждого помощника на каждую жизнь своё">Резкость пробелов <select data-k="splitStyle"><option value="mixed">вперемешку</option><option value="sharp">все резкие</option><option value="calm">все спокойные</option></select></label>
      </div>
      <div class="grp"><h4>Командир (комбинации)</h4>
        <label title="Раздаёт помощникам общие задачи. Выкл — каждый играет сам, как в 1.1">Командир <input type="checkbox" data-c="on"></label>
        <label title="Дальний помощник сливает массу тому, кто ближе к тебе; двое далеко — мелкий вливается в крупного">Эстафета / курьер <input type="checkbox" data-c="relay"></label>
        <label title="Второй кормилец колет ту же часть другим вирусом с другой стороны">Двойной укол <input type="checkbox" data-c="doublePop"></label>
        <label title="Охранник встаёт между кормильцем и крупным врагом, пока тот колет или делится">Прикрытие кормильцев <input type="checkbox" data-c="cover"></label>
        <label title="Не кормить части, которые уже упёрлись в потолок массы сервера — масса сгорит">Не кормить в потолок <input type="checkbox" data-c="noWaste"></label>
      </div>
      <div class="grp"><h4>Безопасность</h4>
        <label title="Кормилец и фермер уходят от врагов, которые могут их съесть">Убегать от врагов <input type="checkbox" data-k="flee"></label>
        <label title="Враг ближе этого (от края до края) — опасен">Опасно ближе <input type="number" step="50" data-k="fleeRadius"></label>
      </div>
      <div class="grp"><h4>Фермер</h4>
        <label>Несёт, когда набрал <span class="two"><input type="number" step="250" data-k="farmMinMass">–<input type="number" step="250" data-k="farmMaxMass"></span></label>
        <label>Оставлять себе <input type="number" step="10" data-k="keepMass"></label>
        <label>Ест колючки <input type="checkbox" data-k="eatViruses"></label>
      </div>
      <div class="grp"><h4>Общее</h4>
        <label>Помощников (макс.) <input type="number" min="1" max="4" data-k="helpers"></label>
        <label>Авторестарт (2–6 с) <input type="checkbox" data-k="autoRespawn"></label>
        <label>Живое движение <input type="checkbox" data-k="alive"></label>
        <label title="Выкл — пароли не сохраняются в браузере">Запоминать пароли <input type="checkbox" data-k="rememberPasswords"></label>
        <label title="Через сколько секунд снова пробовать отклонённого (0 — никогда)">Повтор отклонённых, с <input type="number" min="0" step="10" data-k="autoRetrySec"></label>
      </div>
    </section>

    <section data-pane="sf">
      <button class="btn rec" data-sf title="Отдельный режим для селфид-сервера. Обычную игру не трогает: выключил — всё как было">🍼 Селфид</button>
      <div class="grp"><h4>Помощники</h4>
        <label title="Помощник всегда оставляет себе столько массы — в тебя целиком не уходит">Оставлять себе <input type="number" step="1000" data-k="sfKeep"></label>
        <label title="Слили / только заспавнился — сначала W до этой массы, потом пробелы в тебя">Копить W до <input type="number" step="5000" data-k="sfBuild"></label>
        <label title="На каком расстоянии от края твоей части стоит (ближе — сам не заплывёт в тебя)">Стоит от тебя <input type="number" step="50" data-k="sfGap"></label>
        <label title="W помощников раз в столько миллисекунд">W раз в, мс <input type="number" step="10" min="30" data-k="sfEjectMs"></label>
        <label title="Пробел помощников не чаще, чем раз в столько миллисекунд">Пробел раз в, мс <input type="number" step="10" min="60" data-k="sfSplitMs"></label>
      </div>
      <div class="grp"><h4>Ты</h4>
        <label title="Главное окно само жмёт W в сторону курсора (не нужно лезть в настройки игры). Пока печатаешь в чат — не жмёт">Авто-W мне <input type="checkbox" data-k="sfOwnerW"></label>
        <label>Авто-W раз в, мс <input type="number" step="10" min="30" data-k="sfOwnerWMs"></label>
      </div>
      <div class="hint">Помощники стоят у края твоей части, всё время жмут W и пробелят в тебя. Себе оставляют «оставлять себе», поэтому не умирают. Лимит твоей части берётся с сервера (на селфиде 200к); в полные части не кормят. Если ты их случайно съел — заспавнятся, накопят W и снова начнут.</div>
    </section>

    <section data-pane="keys">
      <div class="grp"><h4>Клавиши (клик по полю → нажми новую)</h4>
        <label>Переключить окно <input type="text" readonly data-k="switchKey"></label>
        <label>Режим карты <input type="text" readonly data-k="mapKey"></label>
        <label>Помощники: пробел <input type="text" readonly data-k="splitKey"></label>
        <label>Помощники: W <input type="text" readonly data-k="ejectKey"></label>
        <label title="Выкл — эти две клавиши работают только в режиме карты">Пробел/W помощников всегда <input type="checkbox" data-k="keysAlways"></label>
      </div>
      <div class="grp"><h4>Шпаргалка</h4>
        <table class="keys hint">
          <tr><td><kbd data-kk="switchKey"></kbd></td><td>смотреть/управлять другим окном</td></tr>
          <tr><td><kbd data-kk="mapKey"></kbd></td><td>режим карты: <kbd>1</kbd>–<kbd>4</kbd> или клик — выбрать, клик по полю — точка, Shift+клик — маршрут, ПКМ/Esc — отмена</td></tr>
          <tr><td><kbd data-kk="splitKey"></kbd> / <kbd data-kk="ejectKey"></kbd></td><td>выбранные (или все) делятся / стреляют W в курсор</td></tr>
          <tr><td><kbd>Alt</kbd>+<kbd>1</kbd>…<kbd>4</kbd></td><td>помощник летит в курсор и делится там, <kbd>Alt</kbd>+<kbd>0</kbd> — все</td></tr>
          <tr><td>⇲</td><td>в карточке: помощник сразу делится в тебя</td></tr>
        </table>
      </div>
    </section>
  </div>
</div>`;
    document.body.appendChild(root);
    const $ = (q) => root.querySelector(q);

    // свернуть / развернуть, вкладки
    const applyOpen = () => root.classList.toggle('min', !cfg.panelOpen);
    $('[data-min]').onclick = () => { cfg.panelOpen = !cfg.panelOpen; saveCfg(); applyOpen(); };
    applyOpen();
    function showTab(t) {
      cfg.tab = t; saveCfg();
      root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
      root.querySelectorAll('[data-pane]').forEach((p) => p.classList.toggle('on', p.dataset.pane === t));
    }
    root.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { showTab(b.dataset.tab); b.blur(); }; });
    showTab(['main', 'set', 'keys', 'sf'].includes(cfg.tab) ? cfg.tab : 'main');

    // перетаскивание за заголовок
    if (cfg.panelPos) Object.assign(root.style, { left: cfg.panelPos.x + 'px', top: cfg.panelPos.y + 'px', right: 'auto', bottom: 'auto' });
    $('.hd').addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const r = root.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
      const mv = (ev) => {
        const x = Math.max(0, Math.min(innerWidth - 60, ev.clientX - ox)), y = Math.max(0, Math.min(innerHeight - 30, ev.clientY - oy));
        Object.assign(root.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
        cfg.panelPos = { x, y };
      };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); saveCfg(); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
      e.preventDefault();
    });

    // Клавиши, набранные в панели, не должны уходить в игру.
    root.addEventListener('keydown', (e) => e.stopPropagation());
    root.addEventListener('keyup', (e) => e.stopPropagation());

    // ---------- настройки и клавиши (data-k) ----------
    const HOTKEYS = ['switchKey', 'mapKey', 'splitKey', 'ejectKey'];
    const RESERVED = new Set(['Space', 'KeyW', 'Escape', 'Enter', 'Tab', 'Digit0', 'Digit1', 'Digit2', 'Digit3', 'Digit4']);
    const keyName = (code) => code === 'Backquote' ? '` (Ё)' : String(code || '').replace(/^Key/, '').replace(/^Digit/, '');
    function syncKeyLabels() {
      root.querySelectorAll('[data-kk]').forEach((el) => { el.textContent = keyName(cfg[el.dataset.kk]); });
      $('[data-mapkey]').textContent = keyName(cfg.mapKey);
    }
    function syncSettingInputs() {
      root.querySelectorAll('[data-k]').forEach((el) => {
        const k = el.dataset.k;
        if (k === 'autoRetrySec') el.value = Math.round(cfg.autoRetryMs / 1000);
        else if (HOTKEYS.includes(k)) el.value = keyName(cfg[k]);
        else if (el.type === 'checkbox') el.checked = !!cfg[k];
        else el.value = cfg[k];
      });
      syncKeyLabels();
    }
    root.querySelectorAll('[data-k]').forEach((el) => {
      const k = el.dataset.k;
      if (k === 'autoRetrySec') {
        el.addEventListener('change', () => { cfg.autoRetryMs = Math.max(0, Math.round(Number(el.value) || 0)) * 1000; el.value = cfg.autoRetryMs / 1000; saveCfg(); });
        return;
      }
      if (HOTKEYS.includes(k)) {
        el.title = 'Кликни и нажми новую клавишу';
        el.addEventListener('keydown', (e) => {
          e.preventDefault();
          if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return;
          const busyBy = HOTKEYS.find((o) => o !== k && cfg[o] === e.code);
          if (RESERVED.has(e.code) || busyBy) {
            el.value = keyName(cfg[k]);
            flash(busyBy ? `«${keyName(e.code)}» уже занята` : `«${keyName(e.code)}» нужна игре — выбери другую`);
            el.blur();
            return;
          }
          cfg[k] = e.code; el.value = keyName(e.code); saveCfg(); syncKeyLabels(); el.blur();
        });
        return;
      }
      el.addEventListener('change', () => {
        if (el.type === 'checkbox') cfg[k] = el.checked;
        else if (k === 'helpers') cfg[k] = Math.max(1, Math.min(4, Number(el.value) || 1));
        else if (k === 'burstSplits') cfg[k] = Math.max(1, Math.min(10, Number(el.value) || 6));
        else if (el.type === 'number') cfg[k] = Math.max(0, Number(el.value) || 0);
        else cfg[k] = el.value.trim();
        if (cfg.explodeMinMass > cfg.explodeMaxMass) cfg.explodeMaxMass = cfg.explodeMinMass;
        if (cfg.farmMinMass > cfg.farmMaxMass) cfg.farmMaxMass = cfg.farmMinMass;
        if (/^sf.*Ms$/.test(k)) cfg[k] = Math.max(k === 'sfSplitMs' ? 60 : 30, cfg[k]); // слишком часто — сервер может кикнуть
        if (el.type !== 'checkbox' && el.type !== 'text') el.value = cfg[k];
        if (el.type === 'checkbox') el.blur(); // чтобы клавиши M/1–4/Ё дальше работали
        saveCfg();
      });
    });
    syncSettingInputs();
    root.querySelectorAll('[data-c]').forEach((el) => {
      const k = el.dataset.c;
      el.checked = !!cfg.cmd[k];
      el.addEventListener('change', () => {
        cfg.cmd[k] = el.checked; saveCfg(); el.blur();
        if (k === 'on' && !el.checked) helpers.forEach((h) => { h.task = null; h.forcedPlan = null; });
      });
    });
    const sfBtn = $('[data-sf]');
    const syncSf = () => { sfBtn.classList.toggle('on', !!cfg.sfOn); sfBtn.textContent = cfg.sfOn ? '🍼 Селфид: ВКЛ' : '🍼 Селфид: выкл'; };
    sfBtn.onclick = () => {
      cfg.sfOn = !cfg.sfOn; saveCfg(); sfBtn.blur(); syncSf();
      helpers.forEach((h) => { h.sf = null; h.fstate = 'start'; h.plan = null; });
      flash(cfg.sfOn ? 'Селфид: авто-W и пробелы в тебя' : 'Селфид выключен — обычная игра');
    };
    syncSf();
    const recBtn = $('[data-rec]');
    const syncRec = () => { recBtn.classList.toggle('on', !!cfg.recordMode); recBtn.textContent = cfg.recordMode ? '🏆 Режим рекорда: ВКЛ' : '🏆 Режим рекорда'; };
    recBtn.onclick = () => {
      cfg.recordMode = !cfg.recordMode; saveCfg(); recBtn.blur(); syncRec();
      helpers.forEach((h) => { h.fstate = 'start'; h.task = null; h.farm = null; h.giving = false; });
      flash(cfg.recordMode ? 'Рекорд: все кормят тебя' : 'Рекорд выключен — роли как были');
    };
    syncRec();

    // ---------- карточки помощников ----------
    const cardsEl = $('[data-cards]');
    cardsEl.innerHTML = cfg.slots.map((_, i) => `
      <div class="card" data-card="${i}">
        <div class="top">
          <i class="dot" data-dot></i><b style="color:${COLORS[i]}">П${i + 1}</b>
          <span class="name" data-name></span>
          <button class="ic" data-chatbtn title="Написать в чат от П${i + 1}">💬</button>
          <button class="ic" data-me title="Ко мне — сразу делиться в меня">⇲</button>
          <button class="ic" data-restart title="Перезайти этим помощником">↻</button>
          <button class="ic" data-on title="Включить/выключить П${i + 1}">⏻</button>
        </div>
        <div class="st" data-st></div>
        <div class="seg">${ROLES.map(([r, label, tip]) => `<button data-role="${r}" title="${tip}">${label}</button>`).join('')}</div>
        <div class="chat" data-chatrow><input type="text" maxlength="120" placeholder="текст от П${i + 1}, Enter"><button class="ic" data-send>➤</button><span class="ok"></span></div>
      </div>`).join('');

    const CHAT_MAX = 120;
    const CHAT_GAP_MS = 1500; // не чаще раза в 1,5 с с одного помощника — чтобы сервер не замутил
    cardsEl.querySelectorAll('[data-card]').forEach((card) => {
      const i = Number(card.dataset.card), idx = i + 1;
      card.querySelectorAll('[data-role]').forEach((b) => {
        b.onclick = () => {
          cfg.slots[i].role = b.dataset.role; saveCfg(); b.blur();
          const h = helpers.get(HELPER_BASE_ID + idx);
          if (h) { if (h.plan && claimedParts.get(h.plan.partId) === h.id) claimedParts.delete(h.plan.partId); h.plan = null; h.fstate = 'start'; h.giving = false; h.farm = null; }
          renderCards();
        };
      });
      card.querySelector('[data-on]').onclick = (e) => { cfg.slots[i].on = !cfg.slots[i].on; saveCfg(); e.currentTarget.blur(); renderCards(); };
      card.querySelector('[data-restart]').onclick = (e) => { restartHelper(idx); lastStartAt = 0; e.currentTarget.blur(); flash('П' + idx + ': перезахожу'); };
      card.querySelector('[data-me]').onclick = (e) => { order(idx, 'owner'); e.currentTarget.blur(); };
      const row = card.querySelector('[data-chatrow]'), input = row.querySelector('input'), ok = row.querySelector('.ok');
      card.querySelector('[data-chatbtn]').onclick = (e) => { row.classList.toggle('open'); e.currentTarget.classList.toggle('lit', row.classList.contains('open')); if (row.classList.contains('open')) input.focus(); else e.currentTarget.blur(); };
      let lastAt = 0;
      const send = () => {
        const text = input.value.trim().slice(0, CHAT_MAX);
        if (!text) return;
        const h = helpers.get(HELPER_BASE_ID + idx);
        if (!h || !h.session) { ok.textContent = '✕'; ok.title = 'помощник не запущен'; return; }
        if (!h.session.net.isOpen()) { ok.textContent = '✕'; ok.title = 'у помощника нет связи (' + (STATUS[h.status] || h.status) + ')'; return; }
        const now = performance.now();
        if (now - lastAt < CHAT_GAP_MS) { ok.textContent = '…'; ok.title = 'слишком часто'; return; }
        lastAt = now;
        h.session.net.sendChat(text);
        input.value = '';
        ok.textContent = '✓'; ok.title = 'отправлено';
        setTimeout(() => { if (ok.textContent === '✓') ok.textContent = ''; }, 1500);
      };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } if (e.key === 'Escape') input.blur(); });
      row.querySelector('[data-send]').onclick = send;
    });

    function renderCards() {
      cardsEl.querySelectorAll('[data-card]').forEach((card) => {
        const i = Number(card.dataset.card), sl = cfg.slots[i];
        card.classList.toggle('off', !sl.on);
        card.querySelector('[data-on]').classList.toggle('lit', !!sl.on);
        card.querySelectorAll('[data-role]').forEach((b) => b.classList.toggle('on', b.dataset.role === sl.role));
        const tgt = SELF.has(norm(sl.target)) ? '' : ` → ${sl.target}`;
        card.querySelector('[data-name]').innerHTML = (sl.nick ? esc(sl.nick) : '<i>твой ник</i>') + (sl.login ? ' <i>· ЛК</i>' : '') + (tgt ? ` <i>${esc(tgt)}</i>` : '');
      });
      const p = $('[data-power]');
      p.textContent = cfg.enabled ? '■ Остановить помощников' : '▶ Запустить помощников';
      p.classList.toggle('stop', !!cfg.enabled);
    }

    // ---------- запуск / остановка ----------
    $('[data-power]').onclick = (e) => {
      cfg.parked = false; // полное выключение / новый запуск — сразу в игру
      e.currentTarget.blur();
      if (cfg.enabled) { cfg.enabled = false; saveCfg(); [...helpers.keys()].forEach(stopHelper); renderCards(); return; }
      if (!PD.primary.net.wsServer) flash('Сначала зайди на сервер (Играть или Наблюдать)');
      openSetup(true);
    };
    $('[data-setup]').onclick = (e) => { e.currentTarget.blur(); openSetup(false); };
    $('[data-map]').onclick = (e) => { e.currentTarget.blur(); setMapMode(!cfg.mapMode); };

    // ---------- окно «Ники и ЛК» (открывается при запуске) ----------
    const IDENTITY = ['nick', 'hasPass', 'nickPass', 'login', 'pass'];
    function openSetup(startAfter) {
      if (document.getElementById('pdmb-setup')) return;
      const m = document.createElement('div');
      m.id = 'pdmb-setup';
      m.innerHTML = `<style>
#pdmb-setup{position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;font:13px/1.4 system-ui,sans-serif;color:#e8eef7}
#pdmb-setup *{box-sizing:border-box}
#pdmb-setup .win{background:#0d1320;border:1px solid #2a3854;border-radius:12px;width:min(680px,95vw);max-height:90vh;overflow:auto;padding:16px 18px;box-shadow:0 10px 40px rgba(0,0,0,.5)}
#pdmb-setup h3{margin:0 0 4px;font-size:17px}
#pdmb-setup .sub{color:#8fa3c4;font-size:12px;margin-bottom:10px}
#pdmb-setup .row{display:grid;grid-template-columns:30px 22px 1.2fr 1.3fr 1fr;gap:7px;align-items:center;padding:8px 0;border-top:1px solid #1b2742}
#pdmb-setup .head{border-top:0;padding:0 0 2px;color:#6f81a3;font-size:11px}
#pdmb-setup .row b{font-size:14px}
#pdmb-setup input[type=text],#pdmb-setup input[type=password]{width:100%;background:#0b1120;color:#e8eef7;border:1px solid #2a3854;border-radius:6px;padding:5px 7px;font:inherit}
#pdmb-setup input::placeholder{color:#5f7090}
#pdmb-setup .pw{display:flex;gap:6px;align-items:center}
#pdmb-setup .pw label{white-space:nowrap;font-size:12px;color:#b9c7dd;display:flex;gap:4px;align-items:center}
#pdmb-setup details{grid-column:3/6;font-size:12px;color:#b9c7dd}
#pdmb-setup details .lk{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:5px}
#pdmb-setup .btns{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}
#pdmb-setup .btns button{border:0;border-radius:7px;padding:8px 16px;cursor:pointer;font-weight:700}
#pdmb-setup .go{background:#3ddc84;color:#08120c}#pdmb-setup .no{background:#1b2742;color:#e8eef7}
</style><div class="win">
        <h3>Помощники</h3>
        <div class="sub">Ник пустой — помощник зайдёт с твоим ником из игры. Ник с паролем — поставь галочку, появится поле.
        «Кому массу» пусто — помогает тебе. Всё сохраняется в этом браузере.</div>
        <div class="row head"><span></span><span>вкл</span><span>ник</span><span>пароль ника</span><span>кому массу</span></div>
        ${cfg.slots.map((sl, i) => `
          <div class="row" data-row="${i}">
            <b style="color:${COLORS[i]}">П${i + 1}</b>
            <input type="checkbox" data-f="on" title="Включён">
            <input type="text" maxlength="15" placeholder="твой ник" data-f="nick">
            <div class="pw"><label><input type="checkbox" data-f="hasPass">с паролем</label><input type="password" placeholder="пароль ника" data-f="nickPass"></div>
            <input type="text" maxlength="15" placeholder="мне" data-f="target">
            <details><summary>Личный кабинет (необязательно — без него заходит гостем)</summary>
              <div class="lk"><input type="text" placeholder="логин ЛК" autocomplete="off" data-f="login"><input type="password" placeholder="пароль ЛК" autocomplete="new-password" data-f="pass"></div>
            </details>
          </div>`).join('')}
        <div class="btns"><button class="no" data-cancel>Отмена</button><button class="go" data-ok>${startAfter ? '▶ Запустить помощников' : 'Сохранить'}</button></div>
      </div>`;
      document.body.appendChild(m);
      m.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') m.querySelector('[data-cancel]').click(); if (e.key === 'Enter' && e.target.tagName === 'INPUT') m.querySelector('[data-ok]').click(); });
      m.addEventListener('keyup', (e) => e.stopPropagation());
      m.querySelectorAll('[data-row]').forEach((row) => {
        const i = Number(row.dataset.row), sl = cfg.slots[i];
        row.querySelectorAll('[data-f]').forEach((el) => {
          const f = el.dataset.f;
          if (el.type === 'checkbox') el.checked = !!sl[f]; else el.value = sl[f] ?? '';
        });
        const pw = row.querySelector('[data-f="nickPass"]'), hp = row.querySelector('[data-f="hasPass"]');
        const upd = () => { pw.style.visibility = hp.checked ? 'visible' : 'hidden'; };
        hp.addEventListener('change', upd); upd();
        if (sl.login) row.querySelector('details').open = true;
      });
      const close = () => m.remove();
      m.querySelector('[data-cancel]').onclick = close;
      m.querySelector('[data-ok]').onclick = () => {
        let onCount = 0;
        m.querySelectorAll('[data-row]').forEach((row) => {
          const i = Number(row.dataset.row), sl = cfg.slots[i];
          const before = IDENTITY.map((k) => sl[k]).join('|');
          row.querySelectorAll('[data-f]').forEach((el) => {
            const f = el.dataset.f;
            sl[f] = el.type === 'checkbox' ? el.checked : (SECRET.includes(f) ? el.value : el.value.trim());
          });
          if (!sl.hasPass) sl.nickPass = '';
          if (sl.on) onCount++;
          if (before !== IDENTITY.map((k) => sl[k]).join('|')) restartHelper(i + 1);
        });
        if (onCount) cfg.helpers = Math.max(cfg.helpers, onCount);
        if (startAfter) cfg.enabled = onCount > 0;
        saveCfg();
        close();
        syncSettingInputs();
        renderCards();
      };
      setTimeout(() => { const first = m.querySelector('[data-f="nick"]'); if (first) first.focus(); }, 30);
    }

    // ---------- кнопки выбора на карте ----------
    const mapBtns = $('[data-mapbtns]');
    mapBtns.innerHTML = COLORS.map((c, i) => `<button data-sel="${i + 1}" style="background:${c}" title="П${i + 1}: выбрать (Ctrl — добавить)">${i + 1}</button>`).join('') +
      `<button class="all" data-sel="0" title="Все">все</button><button class="all" data-clear title="Отменить маршрут выбранных">✕</button>`;
    mapBtns.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      b.blur();
      if (b.hasAttribute('data-clear')) { clearRoute(); return; }
      if (!cfg.mapMode) setMapMode(true);
      select(Number(b.dataset.sel), e.ctrlKey);
    });
    function renderMapButtons() {
      mapBtns.classList.toggle('show', !!cfg.mapMode);
      $('[data-map]').classList.toggle('on', !!cfg.mapMode);
      mapBtns.querySelectorAll('[data-sel]').forEach((b) => b.classList.toggle('sel', Number(b.dataset.sel) > 0 && selected.has(Number(b.dataset.sel))));
    }
    renderMapButtons();
    renderCards();

    // ---------- живой статус ----------
    let lastHtml = '';
    function renderStatus() {
      const activeId = PD.activeSession ? PD.activeSession.id : 1;
      const mainMass = sumMass(ownedCells(PD.primary.app));
      const rows = [], dots = [];
      for (let i = 1; i <= SLOTS; i++) {
        const h = helpers.get(HELPER_BASE_ID + i);
        const st = h ? h.status : 'off';
        dots.push(st);
        let txt, bad = false;
        if (!cfg.slots[i - 1].on) txt = 'выключен';
        else if (!h) txt = cfg.enabled ? 'в очереди на вход' : 'не запущен';
        else if (h.status === 'alive') {
          const mass = sumMass(ownedCells(h.session.app));
          txt = `${mass.toLocaleString('ru-RU')} · ${h.mode}`;
          if (activeId === h.id) txt = '▶ ты управляешь · ' + txt;
          else if (cfg.human && focus.id === h.id) txt = '✋ ' + txt;
          if (cfg.recordMode && cfg.slots[i - 1].role !== 'feed') txt = '🏆 ' + txt;
        } else { txt = (STATUS[h.status] || h.status) + (h.note ? ` (${h.note})` : ''); bad = h.status === 'rejected' || h.status === 'error'; }
        rows.push([txt, bad, h && activeId === h.id]);
      }
      const html = JSON.stringify([activeId, mainMass, rows, dots, cfg.enabled]);
      if (html === lastHtml) return;
      lastHtml = html;
      $('[data-main]').textContent = (activeId === 1 ? '▶ ' : '') + (mainMass ? mainMass.toLocaleString('ru-RU') : '—');
      $('[data-dots]').innerHTML = dots.map((d, i) => `<i class="dot ${d}" title="П${i + 1}"></i>`).join('');
      cardsEl.querySelectorAll('[data-card]').forEach((card, k) => {
        const [txt, bad, act] = rows[k];
        const st = card.querySelector('[data-st]');
        st.textContent = txt; st.title = txt; st.classList.toggle('bad', bad);
        card.querySelector('[data-dot]').className = 'dot ' + dots[k];
        card.classList.toggle('act', !!act);
      });
      renderCards();
    }

    // ================= КЛИЕНТ: интерфейс =================
    (function clientUI() {
      root.style.display = 'none'; // старая панель мультибокса в клиенте не нужна
      const esc2 = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const uiStore = () => PD.primary.stores.ui.getState();
      const curServer = () => PD.primary.net.wsServer || '';
      let toastEl = null, toastT = 0;
      const toast = (t) => {
        if (!toastEl) { toastEl = document.createElement('div'); Object.assign(toastEl.style, { position: 'fixed', left: '50%', top: '64px', transform: 'translateX(-50%)', zIndex: 10003, background: 'rgba(15,17,21,.95)', border: '1px solid #2a2e36', color: '#e6ebf2', padding: '8px 14px', borderRadius: '9px', font: '600 13px system-ui,sans-serif', pointerEvents: 'none', transition: 'opacity .2s' }); document.body.appendChild(toastEl); }
        toastEl.textContent = t; toastEl.style.opacity = '1';
        clearTimeout(toastT); toastT = setTimeout(() => { toastEl.style.opacity = '0'; }, 2200);
      };

      // ---------- лёгкая графика «на лету» (без перезагрузки — то, что игра умеет менять сразу) ----------
      const setGameSetting = (key, value) => {
        try { PD.primary.settings.setSetting({ detail: { key, value } }); } catch {}
        try { const ps = JSON.parse(localStorage.getItem('playerSettings') || '{}'); ps[key] = value; localStorage.setItem('playerSettings', JSON.stringify(ps)); } catch {}
      };
      if (cfg.cl_lite) for (const [k, v] of Object.entries(liteSettings())) { try { if (PD.primary.settings.settingData[k] !== v) setGameSetting(k, v); } catch {} }

      // ---------- камера: отдаление при спавне (игра без «wideView» держит камеру близко) ----------
      const applyZoom = () => {
        try {
          if (PD.primary.settings.settingData.wideView !== true) setGameSetting('wideView', true);
          PD.primary.app.camera.z = Math.max(0.1, 1.6 / Number(cfg.cl_zoom));
        } catch {}
      };
      let wasAliveMain = false;
      setInterval(() => {
        const alive = PD.primary.app.ownedCells.length > 0;
        if (alive && !wasAliveMain) setTimeout(applyZoom, 150); // новая жизнь — снова отдаляем
        wasAliveMain = alive;
      }, 300);
      // обзор у курсора — функция сервера: шлёт ещё и клетки вокруг мыши
      const applyCursorView = () => {
        try { setGameSetting('cursorViewport', !!cfg.cl_cursorView); PD.primary.net.onCursorViewportSettingChanged(!!cfg.cl_cursorView); } catch {}
      };
      if (cfg.cl_cursorView) setTimeout(applyCursorView, 3000);

      // ---------- без ЛК: окна входа/профиля не открываются, кнопка «Вход» спрятана ----------
      const killAuth = () => {
        try {
          const u = uiStore();
          if (u.authOpen) { u.setAuthOpen(false); toast('В клиенте вход в личный кабинет отключён'); }
          if (u.profileOpen) u.setProfileOpen(false);
        } catch {}
      };
      try { PD.primary.stores.ui.subscribe && PD.primary.stores.ui.subscribe(killAuth); } catch {}
      const sweepDom = () => {
        killAuth();
        // кнопка «Вход» в меню
        document.querySelectorAll('button, a').forEach((b) => {
          if (b.closest('#pdc') || b.classList.contains('pdc-hide')) return;
          const t = (b.innerText || '').trim();
          if (t === 'Вход' || t === 'Войти в аккаунт' || t === 'Login' || t === 'Sign in') b.classList.add('pdc-hide');
        });
        // всплывашка «Появились новые гайды»
        if (cfg.cl_clean) document.querySelectorAll('div').forEach((d) => {
          if (d.childElementCount > 12 || d.closest('#pdc')) return;
          const t = d.innerText || '';
          if (t.length < 200 && t.includes('Появились новые гайды')) {
            const card = d.closest('[class*="fixed"], [class*="absolute"]') || d;
            card.style.display = 'none';
          }
        });
      };
      sweepDom();
      setInterval(sweepDom, 1500);

      // ---------- разметка ----------
      const wrap = document.createElement('div');
      wrap.id = 'pdc';
      wrap.innerHTML = `<style>
#pdc{font:12.5px/1.35 system-ui,Segoe UI,sans-serif;color:#e6ebf2;user-select:none}
#pdc *{box-sizing:border-box}
#pdc .pnl{position:fixed;z-index:9999;background:rgba(10,12,16,.92);border:1px solid #23262d;border-radius:10px;width:250px;overflow:hidden}
#pdc .hd{display:flex;align-items:center;gap:7px;padding:7px 10px;cursor:pointer;background:#111419;border-bottom:1px solid #1c2027}
#pdc .hd b{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#9aa4b2;flex:1}
#pdc .hd .ar{color:#5c6573;font-size:10px}
#pdc .bd{padding:8px 10px}
#pdc .pnl.min .bd{display:none}
#pdc .led{width:8px;height:8px;border-radius:50%;background:#444;flex:none}
#pdc .led.ok{background:#3ddc84}#pdc .led.warn{background:#ffb02e}#pdc .led.bad{background:#ff5a5a}
#pdc button{font:inherit;color:inherit;cursor:pointer;border:0;border-radius:7px}
#pdc .big{width:100%;padding:9px 0;font-weight:700;font-size:13.5px;background:#1d6b42;color:#fff}
#pdc .big:hover{filter:brightness(1.15)}
#pdc .big.stop{background:#5a1f24}
#pdc .big.gold{background:#8a6a12}
#pdc .big:disabled{opacity:.45;cursor:default}
#pdc .sm{padding:5px 8px;background:#1a1e25;color:#c9d1dc}
#pdc .sm:hover{background:#232833}
#pdc .row2{display:flex;gap:6px;margin-top:6px}
#pdc .row2 > *{flex:1}
#pdc .muted{color:#7d8694;font-size:11.5px}
#pdc .line{display:flex;justify-content:space-between;gap:6px;margin:3px 0}
#pdc .tg{display:flex;align-items:center;gap:7px;margin:5px 0;cursor:pointer}
#pdc .tg input{accent-color:#3ddc84}
#pdc .who{max-height:150px;overflow:auto;margin-top:6px;border-top:1px solid #1c2027;padding-top:5px}
#pdc .who div{display:flex;justify-content:space-between;font-size:11.5px;padding:1px 0}
#pdc .who .here{color:#3ddc84}
#pdc .pl{display:flex;align-items:center;gap:6px;padding:3px 4px!important;border-radius:6px;cursor:pointer}
#pdc .pl:hover{background:#161a20}
#pdc .pl.rc{background:#3a2a08;outline:1px solid #8a6a12}
#pdc .pl .nk{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pdc [data-chat] .m{margin:2px 0;word-wrap:break-word}
#pdc [data-chat] .m b{color:#8fb7ff}
#pdc [data-chat] .m.me b{color:#3ddc84}
#pdc [data-chat] .m.sys{color:#7d8694;font-style:italic}
#pdc #pdc-clanp.min .bd{display:none}
#pdc .cmp{display:grid;grid-template-columns:22px 1fr;gap:3px 8px;align-items:center;padding:6px 0;border-top:1px solid #1a1e25}
#pdc .cmp:first-of-type{border-top:0}
#pdc .key{width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:12px;color:#0a0c10;cursor:pointer}
#pdc .key.off{background:#2a2e36!important;color:#7d8694}
#pdc .key.pz{outline:2px solid #ffb02e;outline-offset:1px}
#pdc .nm{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pdc .st{grid-column:2;color:#8d96a3;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pdc .st.bad{color:#ff7a7a}
#pdc #pdc-modes{position:fixed;right:8px;bottom:400px;width:270px;z-index:9999;display:grid;grid-template-columns:repeat(7,1fr);gap:4px;background:rgba(10,12,16,.92);border:1px solid #23262d;border-radius:10px;padding:6px}
#pdc #pdc-modes button{width:auto;padding:5px 0;background:#161a20;color:#aab3bf;font-size:9.5px;line-height:1.15;overflow:hidden;text-overflow:ellipsis}
#pdc .chips{display:flex;flex-wrap:wrap;gap:4px}
#pdc .chip{width:auto;padding:3px 8px;background:#161a20;color:#c9d1db;font-size:11.5px;border-radius:12px}
#pdc .chip.on{background:#5a3d0a;color:#ffd27a}
html.pdc-locked #pdc > :not(#pdc-lock), html.pdc-locked #pdc-hud, html.pdc-locked #pdc-srv, html.pdc-locked #pdc-hl { display: none !important; }
#pdc #pdc-lock{position:fixed;inset:0;z-index:10050;background:#050607;display:none;align-items:center;justify-content:center;font:13px system-ui,sans-serif;color:#e6ebf2}
#pdc #pdc-lock .lk{width:min(380px,92vw);text-align:center;background:#0f1115;border:1px solid #2a2e36;border-radius:14px;padding:22px}
#pdc #pdc-lock .t{font-size:20px;font-weight:800;color:#3ddc84;margin-bottom:10px}
#pdc #pdc-lock .lm{font-size:14px;margin-bottom:12px;min-height:18px}
#pdc #pdc-lock [data-lpass],#pdc #pdc-lock [data-lak]{display:flex;gap:6px}
#pdc #pdc-lock input{flex:1;background:#0a0c10;color:#e6ebf2;border:1px solid #2a2e36;border-radius:8px;padding:9px;font:14px system-ui,sans-serif}
#pdc #pdc-lock [data-lak] input{font:12px ui-monospace,monospace}
#pdc #pdc-lock .big{width:auto;padding:0 16px}
#pdc #pdc-modes button span{display:block;font-size:14px;margin-bottom:1px}
#pdc #pdc-modes button.on{background:#1d6b42;color:#fff}
#pdc #pdc-modes .sep{display:none}
#pdc #pdc-modes .keys{grid-column:1/8;display:grid;grid-template-columns:repeat(4,1fr) auto;gap:4px;align-items:center}
#pdc #pdc-modes .keys .key{width:auto;height:24px}
#pdc #pdc-modes .cap{display:none}
#pdc .ov{position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:10001;background:#0f1a14;border:1px solid #2f7a4f;border-radius:12px;padding:14px 18px;text-align:center;min-width:300px;box-shadow:0 10px 40px rgba(0,0,0,.6)}
#pdc .ov h3{margin:0 0 4px;font-size:16px}
#pdc .ov .n{font-size:34px;font-weight:800;color:#3ddc84;margin:4px 0}
#pdc .modal{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:10002;display:flex;align-items:center;justify-content:center}
#pdc .modal .win{background:#0f1115;border:1px solid #2a2e36;border-radius:12px;width:min(460px,94vw);padding:16px}
#pdc .modal h3{margin:0 0 8px;font-size:15px}
#pdc .modal textarea,#pdc .modal input[type=text]{width:100%;background:#0a0c10;color:#e6ebf2;border:1px solid #2a2e36;border-radius:7px;padding:7px;font:12px/1.35 ui-monospace,monospace;user-select:text}
#pdc .modal textarea{height:74px;resize:vertical}
#pdc [data-mapbtn].on{background:#1d6b42;color:#fff}
#pdc .spd{display:grid;grid-template-columns:repeat(5,1fr);gap:3px;margin-top:6px}
#pdc .spd button{padding:4px 0;background:#161a20;color:#9aa4b2;font-size:10.5px;line-height:1.15;border-radius:6px}
#pdc .spd button.on{background:#1d6b42;color:#fff}
#pdc .spd button[data-s="ultra"].on{background:#8a2b12}
#pdc .spd button[data-s="turbo"].on{background:#7a1460}
#pdc [data-ctl].on{background:#8a6a12;color:#fff}
#pdc .modal .lbl{margin:8px 0 3px;color:#9aa4b2;font-size:12px}
#pdmb-setup details{display:none!important}
#pdmb-setup [data-f="target"],#pdmb-setup .row.head span:nth-child(5){visibility:hidden}
#pdmb-overlay{display:none}
</style>
<div class="pnl" id="pdc-team" style="left:8px;top:8px">
  <div class="hd" data-tog="team"><i class="led" data-teamled></i><b>Компаньоны</b><span class="ar" data-ar="team"></span></div>
  <div class="bd">
    <button class="big" data-power></button>
    <button class="sm" data-close style="width:100%;margin-top:5px;padding:6px 0;display:none" title="Отключить компаньонов от сервера совсем">✕ Закрыть компаньонов</button>
    <div data-admrow></div>
    <div class="spd" data-spd title="Темп компаньонов" style="display:none">
      <button data-s="slow" title="Как было: спокойные серии пробелов">🐢<br>Медленно</button>
      <button data-s="mid" title="Чуть быстрее распробеливаются">🚶<br>Средне</button>
      <button data-s="fast" title="По очереди, но каждый по 10 пробелов и сразу в часть">🏃<br>Быстро</button>
      <button data-s="ultra" title="Спавн по очереди почти без пауз, по 10 быстрых пробелов, сразу в часть + колют">⚡<br>Ультра</button>
      <button data-s="turbo" title="Как ты с 5 вкладками на пределе: переключение за миллисекунды, пробелы ~каждые 40 мс, старт сразу после смерти, колют. По-прежнему по одному">🚀<br>Турбо</button>
    </div>
    <div data-cmps style="margin-top:6px"></div>
 <button class="sm" data-sfset style="width:100%;margin-top:6px;padding:6px 8px;text-align:left;display:none" title="Настройки селфида"></button>
 <button class="sm" data-all style="width:100%;margin-top:6px;padding:6px 8px;text-align:left" title="Кому отдают массу: только тебе (ник из панели) или всем подряд — ближайшему игроку от N массы"></button>
    <button class="sm" data-pop style="width:100%;margin-top:6px;padding:6px 8px;text-align:left" title="Колоть твои части вирусом: вкл/выкл и диапазоны массы"></button>
    <button class="sm" data-mapbtn style="width:100%;margin-top:6px;padding:7px 0" title="Карта: всё, что видят ты и компаньоны. Тянуть мышью, колесо — зум">🗺 Обзор карты <span class="muted">(Tab)</span></button>
    <div class="muted" style="font-size:11px;text-align:center;margin-top:4px">F9 — чистый экран (спрятать всё)</div>
    <button class="sm" data-ctl style="width:100%;margin-top:6px;padding:7px 0" title="Только в режиме «Наблюдать»: карта + управление своими компаньонами и (по одному) компаньонами клана">🎮 Управление со спектов <span class="muted">(CapsLock)</span></button>
    <div class="row2"><button class="sm" data-nicks>✎ Ники</button><button class="sm" data-gear>⚙ Экран</button><button class="sm" data-menu title="Открыть меню игры (сервер, ник, выход)">☰ Меню</button></div>
  </div>
</div>
<div class="pnl" id="pdc-clanp" style="right:8px;bottom:8px;width:270px">
  <div class="hd" data-togc><i class="led" data-cled></i><b data-ctitle>Клан</b><span class="ar" data-car></span></div>
  <div class="bd" style="padding:7px 9px">
    <div data-cstat style="font-size:11px;margin-bottom:4px"></div>
    <div data-recv></div>
    <div class="who" data-plist style="max-height:150px;margin-top:4px"></div>
    <div data-lead></div>
    <div data-chat style="height:120px;overflow:auto;margin-top:6px;border-top:1px solid #1c2027;padding-top:5px;font-size:12px;user-select:text"></div>
    <div class="row2" style="margin-top:5px"><input type="text" data-cin maxlength="200" placeholder="секретный чат клана… (Enter)" style="flex:1;background:#0a0c10;color:#e6ebf2;border:1px solid #2a2e36;border-radius:7px;padding:6px 8px;font:12px system-ui,sans-serif"></div>
  </div>
</div>
<div id="pdc-modes">
  <button data-mode="feed" title="Рес → пробелы → плывут к тебе → вливают. Колет вирусом один"><span>🍼</span>Влив</button>
  <button data-mode="stand" title="Все стоят на месте и ничего не делают"><span>⏸</span>Стоять</button>
  <button data-mode="spread" title="Встают вокруг тебя равномерно и ничего не делают"><span>✳</span>Вокруг</button>
  <button data-mode="scout" title="Компаньоны расходятся по четвертям карты и стоят — в обзоре (Tab) видно почти всю карту"><span>🛰</span>Развед.</button>
  <button data-mode="selffeed" title="Селфид-сервер: по очереди распробеливаются до 64 частей и W в себя (масса растёт снежным комом), потом вливают в приниматора"><span>♻</span>Селфид</button>
  <button data-mode="exp" title="Hardcore EXP: плавают по карте и едят еду, обходя игроков и кормушки далеко стороной; по кнопке «🌊 Общий влив» все вливают в приниматора"><span>🍕</span>EXP</button>
  <button data-mode="farm" title="Плавают по карте и собирают еду до 6к, потом отдают всем на карте или приниматорам (настройки — «Кого кормим»)"><span>🌾</span>Фарм</button>
  <div class="sep"></div>
  <div class="keys" data-mkeys></div>
  <div class="cap">1–4: пауза</div>
  <button data-pour style="grid-column:1/-1;display:none;margin-top:4px;padding:6px 8px;border-radius:8px;border:1px solid #2f6fa8;background:#10202f;color:#cfe6ff;font:700 12px system-ui,sans-serif;cursor:pointer">🌊 Общий влив</button>
</div>`;
      document.body.appendChild(wrap);
      const $c = (s) => wrap.querySelector(s);
      // стоп-клавиши: в наших полях ввода игра не должна ловить буквы
      wrap.addEventListener('keydown', (e) => { if (e.target.matches('input,textarea')) e.stopPropagation(); });
      wrap.addEventListener('keyup', (e) => { if (e.target.matches('input,textarea')) e.stopPropagation(); });

      // сворачивание панелей
      const syncFold = () => {
        $c('#pdc-team').classList.toggle('min', !cfg.cl_teamOpen);
        $c('[data-ar="team"]').textContent = cfg.cl_teamOpen ? '▲' : '▼';
      };
      const placeTeam = () => {};
      wrap.querySelectorAll('[data-tog]').forEach((el) => el.addEventListener('click', () => { cfg.cl_teamOpen = !cfg.cl_teamOpen; saveCfg(); syncFold(); }));

      // ---------- компаньоны ----------
      const oldPower = root.querySelector('[data-power]');
      // ▶ Запустить → ■ Остановить (отдают массу и сидят в наблюдении) → ▶ Запустить (сразу в игру) … ✕ Закрыть — отключить
      $c('[data-power]').onclick = (e) => {
        e.currentTarget.blur();
        if (!cfg.enabled) oldPower.click();
        else if (cfg.parked) { unparkHelpers(); toast('Компаньоны снова в игре'); }
        else { parkHelpers(); toast('Компаньоны отдают массу и уходят в наблюдение'); }
        setTimeout(renderTeam, 50);
      };
      $c('[data-spd]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-s]'); if (!b) return; b.blur();
        cfg.speed = b.dataset.s; saveCfg(); lastTeam = ''; renderTeam();
        toast({ slow: 'Темп: медленно (как было)', mid: 'Темп: средне', fast: 'Темп: быстро — по 10 пробелов', ultra: 'Темп: ультра — быстро + колют', turbo: 'Темп: турбо — как ты с 5 вкладками на пределе' }[cfg.speed]);
      });
      $c('[data-close]').onclick = (e) => { e.currentTarget.blur(); if (cfg.enabled) oldPower.click(); toast('Компаньоны отключены'); setTimeout(renderTeam, 50); };
      $c('[data-nicks]').onclick = (e) => { e.currentTarget.blur(); root.querySelector('[data-setup]').click(); };
      $c('[data-menu]').onclick = (e) => { e.currentTarget.blur(); try { uiStore().setMenuState(true); } catch {} };
      $c('[data-gear]').onclick = (e) => { e.currentTarget.blur(); openGfx(); };
      const togglePause = (i) => {
        const sl = cfg.slots[i - 1]; if (!sl) return;
        sl.paused = !sl.paused; saveCfg(); renderTeam();
        toast(`П${i}: ${sl.paused ? 'пауза — стоит' : 'снова в деле'}`);
      };
      const setMode = (m) => {
        cfg.cmode = m; cfg.sfOn = m === 'selffeed'; saveCfg();
        try { syncPop(); } catch {}
        helpers.forEach((h) => { h.sf = null; h.fr = null; h.ex = null; h.expF = null; h.fstate = 'start'; h.plan = null; });
        renderTeam();
        toast({ feed: 'Режим: влив', stand: 'Режим: стоять', spread: 'Режим: вокруг тебя', scout: 'Режим: разведка — смотри обзор (Tab)', selffeed: 'Режим: селфид', exp: `Режим: EXP — ищут кормушки, раскармливают до ${kk(cfg.expTarget || 5400)}, потом авто-W сверху`, farm: `Режим: фарм — собирают до ${kk(cfg.farmTo || 6000)} и отдают ${cfg.farmGive === 'recv' ? 'приниматорам' : 'всем на карте'}` }[m]);
      };
      // после 🎣 байта: ты зашёл играть (своя клетка появилась) — компаньоны сами из наблюдения в игру
      setInterval(() => {
        try {
          if (!window.__pdcBaitParked || window.__pdcBait) return;
          if (PD.primary.app.ownedCells.length > 0 && cfg.enabled && cfg.parked) { window.__pdcBaitParked = false; unparkHelpers(); toast('Ты в игре — компаньоны вернулись из наблюдения'); }
        } catch {}
      }, 1000);
      // ---- 🌊 Общий влив (EXP): все компаньоны клана идут вливать в приниматора ----
      const pourBtn = $c('[data-pour]');
      const expActive = () => cfg.cmode === 'exp' || cfg.slots.some((sl) => sl.mode === 'exp');
      const startPour = (on, by, ms) => {
        try { window.PDMB && window.PDMB.pourAll(on, ms || 90000, by); } catch {}
        toast(on ? `🌊 Общий влив${by ? ' — ' + by : ''}: компаньоны идут вливать в приниматора` : `🌊 Общий влив окончен${by ? ' — ' + by : ''}: снова плавают`);
        syncPour();
      };
      function syncPour() {
        if (!pourBtn) return;
        const st = (window.PDMB && window.PDMB.pourState && window.PDMB.pourState()) || { on: false };
        pourBtn.style.display = expActive() || st.on ? 'block' : 'none';
        pourBtn.textContent = st.on ? `🌊 Общий влив: ${st.left} с — нажми, чтобы остановить` : '🌊 Общий влив (всем в клане)';
        pourBtn.style.background = st.on ? '#1d4f7a' : '#10202f';
      }
      setInterval(syncPour, 1000);
      if (pourBtn) pourBtn.onclick = (e) => {
        e.stopPropagation(); pourBtn.blur();
        const on = !((window.PDMB && window.PDMB.pourState && window.PDMB.pourState().on));
        const me = myNick() || 'кто-то';
        startPour(on, me);
        try { if (typeof window.__pdcPublish === 'function') window.__pdcPublish({ t: 'pour', on, by: me, ts: Date.now() }); } catch {}
      };
      window.__pdcPour = startPour;
      $c('#pdc-modes').addEventListener('click', (e) => {
        const b = e.target.closest('button,[data-k]'); if (!b) return;
        if (b.blur) b.blur();
        if (b.dataset.mode) setMode(b.dataset.mode);
        else if (b.dataset.k) togglePause(Number(b.dataset.k));
      });
      $c('[data-cmps]').addEventListener('click', (e) => { const k = e.target.closest('[data-k]'); if (k) togglePause(Number(k.dataset.k)); });
      window.addEventListener('keydown', (e) => {
        if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || typing()) return;
        if (window.__pdcWin && !e.shiftKey) return; // в программе цифры переключают окна, пауза — Shift+цифра
        const m = /^Digit([1-4])$/.exec(e.code);
        if (!m) return;
        e.preventDefault(); e.stopPropagation();
        togglePause(Number(m[1]));
      }, true);

      const statusOf = (i) => {
        const sl = cfg.slots[i - 1], h = helpers.get(HELPER_BASE_ID + i);
        if (!sl.on) return ['выключен', false];
        if (!h) return [cfg.enabled ? 'ждёт очереди на вход' : 'не запущен', false];
        if (h.status === 'alive') {
          const mass = sumMass(ownedCells(h.session.app));
          const act = PD.activeSession && PD.activeSession.id === h.id ? '▶ ты управляешь · ' : '';
          return [act + mass.toLocaleString('ru-RU') + ' · ' + h.mode, false];
        }
        return [(STATUS[h.status] || h.status) + (h.note ? ` (${h.note})` : ''), h.status === 'rejected' || h.status === 'error'];
      };
      let lastTeam = '';
      const MODE_ICON = { feed: '🍼', farm: '🌾', stand: '⏸', spread: '✳', scout: '🛰', selffeed: '♻', exp: '🍕' };
      const MODE_NAME = { feed: '🍼 Влив', farm: '🌾 Фарм', stand: '⏸ Стоять', spread: '✳ Вокруг', scout: '🛰 Разведка', selffeed: '♻ Селфид', exp: '🍕 EXP' };
      // режим: всем компаньонам (i = 0) или одному (i = номер); '' у одного — «как у всех»
      function applyMode(mode, i) {
        if (i > 0) { const sl = cfg.slots[i - 1]; if (!sl) return; sl.mode = mode && MODE_NAME[mode] ? mode : ''; }
        else if (MODE_NAME[mode]) { cfg.cmode = mode; cfg.sfOn = mode === 'selffeed'; cfg.slots.forEach((sl) => { sl.mode = ''; }); }
        saveCfg();
        helpers.forEach((h) => { if (!(i > 0) || h.index === i) { h.sf = null; h.fr = null; h.ex = null; h.expF = null; h.capAlt = null; h.fstate = 'start'; h.plan = null; } });
        lastTeam = ''; renderTeam(); try { syncPop(); } catch {}
      }
      function renderTeam() {
        const rows = cfg.slots.map((sl, k) => [sl.nick || '', sl.on, sl.paused, ...statusOf(k + 1), sl.mode || '']);
        const key = JSON.stringify([rows, cfg.enabled, cfg.cmode, cfg.parked, cfg.speed]);
        if (key === lastTeam) return;
        lastTeam = key;
        const p = $c('[data-power]');
        const running = cfg.enabled && !cfg.parked;
        p.textContent = running ? '■ Остановить компаньонов' : '▶ Запустить компаньонов';
        p.title = running ? 'Отдадут массу и сядут в наблюдение (не отключаются). Совсем отключить — «✕ Закрыть»' : '';
        p.classList.toggle('stop', running);
        $c('[data-close]').style.display = cfg.enabled ? 'block' : 'none';
        wrap.querySelectorAll('[data-spd] [data-s]').forEach((b) => b.classList.toggle('on', b.dataset.s === (cfg.speed || 'slow')));
        $c('[data-cmps]').innerHTML = rows.map(([nick, on, pz, st, bad, md], k) => `
          <div class="cmp"><div class="key ${on ? '' : 'off'} ${pz ? 'pz' : ''}" data-k="${k + 1}" style="background:${COLORS[k]}" title="Клавиша ${window.__pdcWin ? 'Shift+' : ''}${k + 1}: пауза/вернуть">${k + 1}</div>
          <div class="nm">${nick ? esc2(nick) : '<span class="muted">твой ник</span>'}${pz ? ' <span class="muted">· пауза</span>' : ''}${md ? ` <span style="color:#ffb02e" title="Режим этого компаньона выдал админ">${MODE_ICON[md] || ''}</span>` : ''}</div>
          <div class="st ${bad ? 'bad' : ''}" title="${esc2(st)}">${esc2(st)}</div></div>`).join('');
        wrap.querySelectorAll('#pdc-modes [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === cfg.cmode));
        $c('[data-mkeys]').innerHTML = cfg.slots.map((sl, k) => `<div class="key ${sl.on ? '' : 'off'} ${sl.paused ? 'pz' : ''}" data-k="${k + 1}" style="background:${COLORS[k]}" title="П${k + 1}: пауза/вернуть (${window.__pdcWin ? 'Shift+' : ''}${k + 1})">${k + 1}</div>`).join('');
        const alive = [...helpers.values()].filter((h) => h.status === 'alive').length;
        $c('[data-teamled]').className = 'led ' + (!cfg.enabled ? '' : alive ? 'ok' : 'warn');
        placeTeam();
      }

      // ---------- графика ----------
      function openGfx() {
        const m = document.createElement('div');
        m.className = 'modal';
        m.innerHTML = `<div class="win"><h3>Графика и экран</h3>
          <label class="tg"><input type="checkbox" data-g="cl_lite"> Лёгкая графика (чёрный фон, без анимаций, мультискинов, теней, записи повторов)</label>
          <label class="tg"><input type="checkbox" data-g="cl_skins"> Показывать скины игроков</label>
          <label class="tg"><input type="checkbox" data-g="cl_clean"> Чистый экран (только лидерборд и чат)</label>
          <label class="tg"><input type="checkbox" data-g="cl_hud"> Счётчик рекорда вверху (кого кормим, масса, части в лимите, таймер)</label>
          <label class="tg"><input type="checkbox" data-g="cl_srvbar"> Строка сервера вверху (онлайн, аптайм, масса карты, еда, вирусы, твоя масса)</label>
          <label class="tg"><input type="checkbox" data-g="humanInput"> 🧍 Живые руки: компаньоны жмут и водят мышью как человек с вкладками (медленнее, но не отличить от игрока)</label>
          <label class="tg"><input type="checkbox" data-g="cl_clanAllow"> Главный может переносить меня на свой сервер</label>
          <label class="tg"><input type="checkbox" data-g="cl_allowCtl"> Клан может управлять моими компаньонами (по одному, до смерти компаньона)</label>
          <div class="lbl">Только для админа — ключ админа (вставить один раз):</div>
          <div class="row2"><input type="text" data-lkey placeholder="PDA1.…" style="font:12px ui-monospace,monospace"><button class="sm" data-lkeyok style="flex:none">OK</button></div>
          <div class="muted" data-lkeyst></div>
          <label class="tg"><input type="checkbox" data-g="cl_hl"> Подсветка твоих частей: красная — в лимите (туда не вливают), оранжевая пунктирная — подходит под укол</label>
          <label class="tg"><input type="checkbox" data-g="cl_gameMenu"> Показать настройки игры (левый верх)</label>
          <div class="lbl">Отдаление камеры при спавне: <b data-zv></b> <span class="muted">(колесом мыши можно дальше/ближе, вплоть до всей карты)</span></div>
          <input type="range" min="0.5" max="6" step="0.1" data-zoom style="width:100%;accent-color:#3ddc84">
          <div class="lbl">Наблюдатели для обзора карты (Tab): <b data-scv></b></div>
          <input type="range" min="0" max="4" step="1" data-scouts style="width:100%;accent-color:#3ddc84">
          <div class="muted">Свободные окна заходят «Наблюдать» и бегают по карте — в обзоре видно почти всю карту. Всего окон не больше 5: сначала компаньоны, наблюдателям — что осталось.</div>
          <label class="tg"><input type="checkbox" data-g="cl_cursorView"> Обзор у курсора — сервер дополнительно показывает клетки вокруг мыши (куда смотришь)</label>
          <div class="muted">Сколько клеток вокруг тебя присылает сервер, решает сам сервер — клиент это не увеличит. Отдаление показывает всю карту, а клетки видны там, где «видит» сервер: вокруг тебя и (с обзором у курсора) вокруг мыши.</div>
          <div class="muted" style="margin-top:6px">Вход в личный кабинет в клиенте отключён всегда — все играют по нику (с паролем ника или без).</div>
          <div class="row2" style="margin-top:12px"><button class="sm" data-x>Закрыть</button><button class="big" data-rl style="padding:6px 0">Применить (перезагрузка)</button></div></div>`;
        wrap.appendChild(m);
        m.querySelectorAll('[data-g]').forEach((el) => { el.checked = /^(cl_hud|cl_srvbar|humanInput)$/.test(el.dataset.g) ? cfg[el.dataset.g] !== false : !!cfg[el.dataset.g]; el.onchange = () => { cfg[el.dataset.g] = el.checked; saveCfg(); applyHtmlFlags(); if (el.dataset.g === 'cl_skins') setGameSetting('skins', el.checked); if (el.dataset.g === 'cl_cursorView') applyCursorView(); }; });
        const lk = m.querySelector('[data-lkey]'), lks = m.querySelector('[data-lkeyst]');
        lks.textContent = isAdmin() ? `🛡 Ты админ №${clan.adm.n}` : '';
        m.querySelector('[data-lkeyok]').onclick = async () => {
          const ok = await tryAdminKey(lk.value); lk.value = '';
          lks.textContent = ok ? `🛡 Ты админ №${clan.adm.n}` : 'Ключ не подходит';
        };
        const zr = m.querySelector('[data-zoom]'), zv = m.querySelector('[data-zv]');
        const showZ = () => { zv.textContent = Number(cfg.cl_zoom) === 1 ? '×1 (как в игре)' : '×' + cfg.cl_zoom; };
        zr.value = cfg.cl_zoom; showZ();
        zr.oninput = () => { cfg.cl_zoom = Number(zr.value); showZ(); applyZoom(); };
        zr.onchange = () => { saveCfg(); zr.blur(); };
        const sr = m.querySelector('[data-scouts]'), sv = m.querySelector('[data-scv]');
        const showS = () => { const a = scoutsAllowed(); sv.textContent = Number(cfg.cl_scouts) ? `${cfg.cl_scouts}${a < cfg.cl_scouts ? ` (свободно окон: ${a})` : ''}` : 'выкл'; };
        sr.value = cfg.cl_scouts; showS();
        sr.oninput = () => { cfg.cl_scouts = Number(sr.value); showS(); };
        sr.onchange = () => { saveCfg(); sr.blur(); };
        m.querySelector('[data-x]').onclick = () => m.remove();
        m.querySelector('[data-rl]').onclick = () => {
          if (cfg.cl_lite) { try { const ps = JSON.parse(localStorage.getItem('playerSettings') || '{}'); Object.assign(ps, liteSettings()); localStorage.setItem('playerSettings', JSON.stringify(ps)); } catch {} }
          location.reload();
        };
        m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
      }

      // ================= КЛАН: все, у кого клиент, — в одном клане; вход по паролю клана =================
      // Канал — публичные MQTT-брокеры. Все сообщения клана зашифрованы паролем клана (AES-GCM): без пароля их
      // не прочитать и не подделать — ни чужим, ни брокеру. Пароль ставят админы (2 ключа админа, вставляются
      // один раз); админам пароль не нужен. Игрок вводит пароль при запуске и заново каждые 3 часа.
      // Пароль (в виде проверки, сам пароль — только для админов), соль и бан-лист админ публикует
      // подписанной «настройкой клана» — её подпись проверяет каждый клиент.
      // Связь клана — публичные MQTT-брокеры (без дневных лимитов, в отличие от ntfy.sh). Подключаемся сразу
      // к двум и шлём в оба: упадёт один — связь останется; одинаковые сообщения отбрасываем по mid.
      const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
      // ---- мини-клиент MQTT 3.1.1 поверх WebSocket (QoS 0, retained) — связь клана без дневных лимитов ----
      function MiniMqtt(url, onMsg, onState) {
        const te2 = new TextEncoder(), td2 = new TextDecoder();
        const self = { url, ok: false, ws: null, subs: [], closed: false, backoff: 1500, ping: 0 };
        const vlen = (n) => { const out = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0); return out; };
        const str = (s) => { const b = te2.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
        const pkt = (type, body) => new Uint8Array([type, ...vlen(body.length), ...body]);
        const send = (u8) => { try { if (self.ws && self.ws.readyState === 1) { self.ws.send(u8); return true; } } catch {} return false; };
        let buf = new Uint8Array(0);
        const onData = (data) => {
          const add = new Uint8Array(data); const nb = new Uint8Array(buf.length + add.length); nb.set(buf); nb.set(add, buf.length); buf = nb;
          for (;;) {
            if (buf.length < 2) return;
            let mul = 1, len = 0, i = 1, b;
            do { if (i >= buf.length) return; b = buf[i++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
            if (buf.length < i + len) return;
            const type = buf[0] >> 4, body = buf.subarray(i, i + len);
            buf = buf.slice(i + len);
            if (type === 2) { // CONNACK
              if (body[1] === 0) { self.ok = true; self.backoff = 1500; let id = 1; for (const t of self.subs) send(pkt(0x82, [0, id++, ...str(t), 0])); onState && onState(self); }
            } else if (type === 3) { // PUBLISH
              const tl = (body[0] << 8) | body[1];
              const topic = td2.decode(body.subarray(2, 2 + tl));
              try { onMsg(topic, td2.decode(body.subarray(2 + tl))); } catch {}
            }
          }
        };
        const connect = () => {
          if (self.closed) return;
          let ws;
          try { ws = new WebSocket(url, 'mqtt'); } catch { setTimeout(connect, self.backoff); return; }
          ws.binaryType = 'arraybuffer';
          self.ws = ws; buf = new Uint8Array(0);
          ws.onopen = () => {
            const cid = 'pdc' + Math.random().toString(36).slice(2, 12);
            send(pkt(0x10, [...str('MQTT'), 4, 0x02, 0, 60, ...str(cid)]));
          };
          ws.onmessage = (e) => onData(e.data);
          ws.onclose = () => { const was = self.ok; self.ok = false; if (was) onState && onState(self); if (self.ws === ws && !self.closed) { setTimeout(connect, self.backoff); self.backoff = Math.min(30000, self.backoff * 2); } };
          ws.onerror = () => {};
        };
        self.subscribe = (t) => { self.subs.push(t); if (self.ok) send(pkt(0x82, [0, self.subs.length, ...str(t), 0])); };
        self.publish = (topic, text, retain) => self.ok && send(pkt(0x30 | (retain ? 1 : 0), [...str(topic), ...te2.encode(text)]));
        self.close = () => { self.closed = true; try { self.ws.close(); } catch {} };
        self.ping = setInterval(() => send(new Uint8Array([0xc0, 0])), 30000);
        connect();
        return self;
      }

      const CLAN = { topic: 'pdce2d33d1c4852510167511609835729', admins: [{"x": "qP-ga4XPOugVgqwrV_bK1V1z8rzF2BWCQIkIhfHNDwY", "y": "QOEYUDbFLzEcbd_Y3M7n2XTZA-qXR-jy1O8UDqJpxoQ"}, {"x": "VMW-puuA8locLthUefOA-1Xg_4iTqVwmMOPNacfS9RM", "y": "lGfHqeR2ccpkqz-q6zCChh6eM8nkUhj9Q_z8QM3rTXA"}] };
      const TOP = `pdc/${CLAN.topic}`;
      const RELOCK_MS = 3 * 60 * 60 * 1000;
      const te = new TextEncoder(), td = new TextDecoder();
      const b64u = { enc: (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }, dec: (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0)) };
      const cat = (a, b) => { const r = new Uint8Array(a.length + b.length); r.set(a, 0); r.set(b, a.length); return r; };
      const clan = { ws: null, ok: false, adm: null, pubs: [], ccfg: null, key: null, keyChk: '', adminPass: '', cfgSeenAt: 0, needAt: 0, polled: false, lastTs: 0, lastFeedTs: 0, who: new Map(), cid: Math.random().toString(36).slice(2, 10), backoff: 1000, lastHere: 0, lastSrv: null, lastHp: '', pending: null };
      // постоянный номер устройства (для бана); ник можно сменить, поэтому баним и по нику, и по устройству
      let DID = '';
      try { DID = localStorage.getItem('pdc.did') || ''; } catch {}
      if (!/^[a-z0-9]{12}$/.test(DID)) { DID = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join(''); try { localStorage.setItem('pdc.did', DID); } catch {} }
      const isAdmin = () => !!clan.adm;
      const isLeader = isAdmin;
      const myNick = () => mainConn().nickname || PD.primary.app.userNickName || 'игрок';
      const ECP = { name: 'ECDSA', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', hash: 'SHA-256' };
      async function loadKeys() {
        clan.pubs = [];
        for (const a of CLAN.admins) { try { clan.pubs.push(await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: a.x, y: a.y, ext: true }, ECP, false, ['verify'])); } catch { clan.pubs.push(null); } }
        clan.adm = null;
        const m = /^PDA1\.([A-Za-z0-9_-]{40,50})\.([A-Za-z0-9_-]{40,46})$/.exec(String(cfg.cl_adminKey || '').trim());
        if (!m) return;
        for (let i = 0; i < CLAN.admins.length; i++) {
          try {
            const a = CLAN.admins[i];
            const pk = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: a.x, y: a.y, d: m[1], ext: true }, ECP, false, ['sign']);
            const probe = te.encode('probe');
            const sig = await crypto.subtle.sign(SIG, pk, probe);
            if (clan.pubs[i] && await crypto.subtle.verify(SIG, clan.pubs[i], sig, probe)) {
              const sec = await crypto.subtle.importKey('raw', b64u.dec(m[2]), 'AES-GCM', false, ['encrypt', 'decrypt']);
              clan.adm = { priv: pk, sec, n: i + 1 };
              break;
            }
          } catch {}
        }
      }
      async function signP(obj) { const p = JSON.stringify(obj); return { p, s: b64u.enc(await crypto.subtle.sign(SIG, clan.adm.priv, te.encode(p))) }; }
      async function verifyP(env) {
        if (!env || typeof env.p !== 'string' || typeof env.s !== 'string' || env.p.length > 20000) return null;
        for (const pub of clan.pubs) { if (!pub) continue; try { if (await crypto.subtle.verify(SIG, pub, b64u.dec(env.s), te.encode(env.p))) return JSON.parse(env.p); } catch {} }
        return null;
      }
      async function deriveRaw(pass, salt) {
        const base = await crypto.subtle.importKey('raw', te.encode(String(pass).trim().normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
        return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64u.dec(salt), iterations: 150000 }, base, 256));
      }
      const chkOf = async (raw) => b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', cat(raw, te.encode('pdc-chk')))).slice(0, 16));
      async function encB(key, bytes) { const iv = crypto.getRandomValues(new Uint8Array(12)); return b64u.enc(cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes)))); }
      async function decB(key, s) { const b = b64u.dec(s); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12))); }
      async function setKey(raw) { clan.key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']); clan.keyChk = await chkOf(raw); }
      const curCfg = () => (clan.ccfg && clan.ccfg.p) || null;
      const banned = () => {
        if (isAdmin()) return false;
        if (gate && gate.forceBan) return true; // админ прислал прямую команду «бан»
        const c = curCfg(); if (!c) return false;
        const nk = norm(myNick());
        return (c.bans || []).some((b) => b.id === DID || (b.nick && norm(b.nick) === nk));
      };
      const unlocked = () => isAdmin() || (!!clan.key && !!curCfg() && clan.keyChk === curCfg().chk && Date.now() - (Number(cfg.cl_uat) || 0) < RELOCK_MS && !banned());
      const locked = () => !unlocked();

      // ---------- связь ----------
      async function post(obj, tag) {
        const text = JSON.stringify({ ...obj, mid: Math.random().toString(36).slice(2, 12) });
        let sent = false;
        // настройка клана (пароль/бан-лист) — «retained»: брокер отдаёт её каждому, кто подключится позже
        for (const c of clan.mq || []) { try { sent = c.publish(tag === 'cfg' ? TOP + '/cfg' : TOP + '/m', text, tag === 'cfg') || sent; } catch {} }
        return sent;
      }
      async function publish(m) { if (!clan.key || locked()) return false; return post({ v: 3, e: await encB(clan.key, te.encode(JSON.stringify(m))) }); }
      window.__pdcPublish = (m) => publish({ ...m, cid: clan.cid }); // для кнопок вне клан-блока (общий влив)
      // настройка клана (пароль/бан-лист), подписанная админом: новее — заменяет старую
      async function applyCfg(env, seenAt) {
        const p = await verifyP(env);
        if (!p || p.t !== 'cfg' || typeof p.chk !== 'string' || typeof p.salt !== 'string') return false;
        if (seenAt) clan.cfgSeenAt = Math.max(clan.cfgSeenAt, seenAt);
        if (clan.ccfg && Number(p.ts) <= Number(clan.ccfg.p.ts)) return false;
        clan.ccfg = { p, env: { p: env.p, s: env.s } };
        if (gate.forceBan && !(p.bans || []).some((b) => b.id === DID || (b.nick && norm(b.nick) === norm(myNick())))) { gate.forceBan = false; gate.banDone = false; } // разбанили
        cfg.cl_ccfg = clan.ccfg.env;
        if (isAdmin() && p.adm) {
          try { clan.adminPass = td.decode(await decB(clan.adm.sec, p.adm)); if (clan.keyChk !== p.chk) { await setKey(await deriveRaw(clan.adminPass, p.salt)); setTimeout(() => sayHere('admin'), 300); } } catch { clan.adminPass = ''; }
        } else if (clan.keyChk && clan.keyChk !== p.chk) {
          clan.key = null; clan.keyChk = ''; cfg.cl_ukey = ''; gate.msg = 'Админ сменил пароль — введи новый, без него клиент не работает';
          shutdownForLock('pass');
        }
        saveCfg();
        if (gate.cand && !unlocked()) await tryCand();
        syncLock(); lastClan = ''; renderClan(); renderAdmin();
        return true;
      }
      // настройку клана брокер присылает сам при подписке (retained); нет за 6 с — просим, кто онлайн, прислать
      async function pollCfg() {
        for (let k = 0; k < 30 && !clan.cfgSeenAt; k++) await new Promise((z) => setTimeout(z, 200));
        clan.polled = true;
        if (!clan.cfgSeenAt) requestCfg();
        syncLock();
      }
      // нет свежей настройки в кэше ntfy — просим, кто онлайн, прислать её ещё раз
      function requestCfg() { const now = Date.now(); if (now - clan.needAt < 60000) return; clan.needAt = now; post({ v: 3, t: 'need', ts: now }); }
      const republish = () => clan.ccfg && post({ v: 3, t: 'cfg', ...clan.ccfg.env }, 'cfg');
      function onNeed() {
        if (!clan.ccfg) return;
        const asked = Date.now();
        setTimeout(() => { if (clan.cfgSeenAt < asked) republish(); }, isAdmin() ? 300 : 1200 + Math.random() * 5000);
      }
      // ntfy хранит сообщения ~12 ч: раз в ~9–11 ч кто-нибудь онлайн повторяет настройку (видит повтор — не дублирует)
      const jitter = (parseInt(DID.slice(0, 4), 36) % 120) * 60 * 1000;
      setInterval(() => { if (clan.ok && clan.ccfg && Date.now() - clan.cfgSeenAt > 9 * 3600 * 1000 + jitter) republish(); }, 10 * 60 * 1000);

      async function onRaw(raw) {
        let m; try { m = JSON.parse(raw); } catch { return; }
        if (!m || m.v !== 3) return;
        if (m.t === 'cfg') { await applyCfg(m, Date.now()); return; }
        if (m.t === 'need') { onNeed(); return; }
        if (typeof m.e !== 'string' || !clan.key || locked()) return;
        let x; try { x = JSON.parse(td.decode(await decB(clan.key, m.e))); } catch { return; }
        if (x && typeof x === 'object') onClanMsg(x);
      }
      const sayHere = (why) => {
        if (locked()) return;
        clan.lastHere = Date.now(); clan.lastSrv = curServer();
        const hp = helpersInfo(); clan.lastHp = JSON.stringify(hp) + (cfg.enabled ? (cfg.parked ? 'p' : 'r') : 'o');
        const hs = cfg.enabled ? (cfg.parked ? 'park' : 'run') : 'off';
        publish({ t: 'here', nick: myNick(), srv: curServer(), cid: clan.cid, did: DID, adm: isAdmin() ? clan.adm.n : 0, ctl: cfg.cl_allowCtl !== false ? 1 : 0, hp, hs, hn: cfg.slots.filter((sl) => sl.on).length, cm: cfg.cmode || 'feed', ver: VERSION, ts: Date.now(), why });
      };
      const seenMid = new Map();
      function onRelayMsg(topic, text) {
        if (!text) return;
        let m; try { m = JSON.parse(text); } catch { return; }
        if (m && m.mid) {
          if (seenMid.has(m.mid)) return; // то же сообщение со второго брокера
          seenMid.set(m.mid, Date.now());
          if (seenMid.size > 1000) { let k = 0; for (const key of seenMid.keys()) { seenMid.delete(key); if (++k > 400) break; } }
        }
        onRaw(text);
      }
      function onMqState() {
        const was = clan.ok;
        clan.ok = (clan.mq || []).some((c) => c.ok);
        renderClan();
        if (clan.ok && !was) sayHere('join');
      }
      function connectRelay() {
        if (clan.mq) return;
        const mk = window.__pdcFakeRelay || ((u, onMsg, onSt) => MiniMqtt(u, onMsg, onSt)); // __pdcFakeRelay — только для тестов
        clan.mq = BROKERS.map((u) => { const c = mk(u, onRelayMsg, onMqState); if (!c.url) c.url = u; c.subscribe(TOP + '/m'); c.subscribe(TOP + '/cfg'); return c; });
      }
      // мои компаньоны для клана: номер, id игрока на сервере (по нему клан узнаёт клетки), ник
      const helpersInfo = () => [...helpers.values()]
        .filter((h) => h.session && h.session.net.isOpen && h.session.net.isOpen() && !['rejected', 'error', 'parked'].includes(h.status)) // и мёртвые на ресе — чтобы участки фарма не перескакивали
        .map((h) => ({ i: h.index, pid: h.session.net.pid, nick: String(helperIdentity(h).nickName || '').slice(0, 20), m: (cfg.slots[h.index - 1] || {}).mode || '' }));
      // карта «id игрока на сервере → чей это компаньон» (для подсветки, управления и чтобы фарм не кормил их)
      let cpCache = { at: 0, m: new Map() };
      const clanPids = () => {
        if (Date.now() - cpCache.at < 700) return cpCache.m;
        const m = new Map();
        for (const [cid, w] of clan.who) if (Date.now() - w.at < 11 * 60 * 1000 && w.srv === curServer()) for (const x of w.hp || []) m.set(x.pid, { cid, i: x.i, owner: w.nick, hnick: x.nick, ctl: w.ctl });
        cpCache = { at: Date.now(), m };
        return m;
      };
      // фарм: участки 4×4 раздаются всем компаньонам клана на этом сервере одинаково у всех клиентов
      // (порядок — по id клиента, потом по номеру компаньона), разбросаны по карте; без лишних сообщений
      const ZORDER = [0, 15, 3, 12, 5, 10, 6, 9, 1, 14, 7, 8, 2, 13, 4, 11];
      let fzCache = { at: 0, v: null };
      window.__pdcFarmZones = () => {
        if (Date.now() - fzCache.at < 2000) return fzCache.v;
        const srv = curServer();
        let v = null;
        if (srv) {
          const mine = helpersInfo().map((x) => ({ i: x.i }));
          const list = [{ cid: clan.cid, hp: mine, me: true }];
          for (const [cid, w] of clan.who) if (w.srv === srv && Date.now() - w.at < 11 * 60 * 1000 && (w.hp || []).length) list.push({ cid, hp: w.hp });
          list.sort((a, b) => (a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0));
          const home = new Map(), taken = new Set();
          let k = 0;
          for (const e of list) for (const x of [...e.hp].sort((a, b) => a.i - b.i)) { const z = ZORDER[k % 16]; k++; if (e.me) home.set(x.i, z); else taken.add(z); }
          v = { home, taken };
        }
        fzCache = { at: Date.now(), v };
        return v;
      };
      // движку: свои — игроки клана и их компаньоны (их не обходят как чужих, не кормят фармом)
      window.__pdcIsClanHelper = (pid) => clanPids().has(pid);
      window.__pdcFriend = (c) => {
        if (clanPids().has(c.pid)) return true;
        for (const w of clan.who.values()) if (norm(w.nick) === c.nick && w.srv === curServer()) return true;
        return false;
      };

      // ---------- вход по паролю (экран блокировки) ----------
      const gate = { cand: null, msg: '', busy: false, graceAt: 0, forceBan: false, banDone: false };
      // заблокировали (бан / смена пароля): компаньоны закрываются СРАЗУ, карта и управление — тоже
      function shutdownForLock(why) {
        try { if (cfg.enabled) { cfg.parked = false; cfg.enabled = false; saveCfg(); [...helpers.keys()].forEach(stopHelper); try { renderCards(); } catch {} } } catch {}
        try { if (mv.open) openMap(false); if (ctl.on) setCtl(false); } catch {}
        try { scouts.forEach((sc) => stopScout(sc)); } catch {}
        gate.graceAt = 0;
      }
      async function enforceBan() {
        if (gate.banDone) return;
        gate.banDone = true;
        shutdownForLock('ban');
        // подтверждение админу (последнее сообщение, дальше клиент молчит)
        try { if (clan.key) post({ v: 3, e: await encB(clan.key, te.encode(JSON.stringify({ t: 'bye', cid: clan.cid, why: 'banned', nick: myNick(), ts: Date.now() }))) }); } catch {}
      }
      const lockEl = document.createElement('div');
      lockEl.id = 'pdc-lock';
      lockEl.innerHTML = `<div class="lk">
        <div class="t">PetriDish Client</div>
        <div data-lmsg class="lm"></div>
        <div data-lpass><input type="password" data-lin placeholder="пароль клана" autocomplete="off" maxlength="64"><button class="big" data-lgo>Войти</button></div>
        <div class="muted" data-lnote style="margin-top:8px"></div>
        <div style="margin-top:14px"><a href="#" data-ladm class="muted">У меня ключ админа</a></div>
        <div data-lak style="display:none;margin-top:6px"><input type="text" data-lkin placeholder="PDA1.…" autocomplete="off"><button class="sm" data-lkgo>OK</button></div>
      </div>`;
      wrap.appendChild(lockEl);
      const lq = (s) => lockEl.querySelector(s);
      lockEl.addEventListener('keydown', (e) => e.stopPropagation());
      lockEl.addEventListener('keyup', (e) => e.stopPropagation());
      lq('[data-lgo]').onclick = () => { const v = lq('[data-lin]').value; lq('[data-lin]').value = ''; submitPass(v); };
      lq('[data-lin]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lq('[data-lgo]').click(); } });
      lq('[data-ladm]').onclick = (e) => { e.preventDefault(); const b = lq('[data-lak]'); b.style.display = b.style.display === 'none' ? 'flex' : 'none'; };
      lq('[data-lkgo]').onclick = async () => { const ok = await tryAdminKey(lq('[data-lkin]').value); lq('[data-lkin]').value = ''; if (!ok) { gate.msg = 'Ключ админа не подходит'; syncLock(); } };
      async function tryAdminKey(v) {
        const was = cfg.cl_adminKey;
        cfg.cl_adminKey = String(v || '').trim(); await loadKeys();
        if (!isAdmin()) { cfg.cl_adminKey = was; await loadKeys(); saveCfg(); return false; }
        saveCfg();
        if (clan.ccfg && clan.ccfg.p.adm) { try { clan.adminPass = td.decode(await decB(clan.adm.sec, clan.ccfg.p.adm)); await setKey(await deriveRaw(clan.adminPass, clan.ccfg.p.salt)); } catch {} }
        gate.msg = ''; syncLock(); sayHere('admin'); lastClan = ''; renderClan(); renderAdmin();
        toast(`🛡 Ты админ №${clan.adm.n}` + (clan.ccfg ? '' : ' — поставь пароль клана (🛡 Админ)'));
        return true;
      }
      async function submitPass(pass) {
        pass = String(pass || '').trim();
        if (!pass || gate.busy) return;
        gate.cand = pass; gate.msg = 'Проверяю…'; syncLock();
        await tryCand();
      }
      async function tryCand() {
        if (!gate.cand) return;
        const c = curCfg();
        if (!c) { gate.msg = 'Пароль проверится, как только будет связь с кланом (кто-то из клана онлайн или админ поставит пароль)'; requestCfg(); syncLock(); return; }
        gate.busy = true;
        try {
          const raw = await deriveRaw(gate.cand, c.salt);
          if (await chkOf(raw) !== c.chk) { gate.cand = null; gate.msg = 'Неверный пароль'; return; }
          await setKey(raw);
          gate.cand = null; gate.msg = '';
          cfg.cl_ukey = b64u.enc(raw); cfg.cl_uat = Date.now(); saveCfg();
          if (banned()) return;
          toast('Пароль принят — клиент открыт на 3 часа');
          setTimeout(() => sayHere('unlock'), 200);
        } finally { gate.busy = false; syncLock(); lastClan = ''; renderClan(); }
      }
      function syncLock() {
        const lk = locked();
        lockEl.style.display = lk ? 'flex' : 'none';
        document.documentElement.classList.toggle('pdc-locked', lk);
        if (!lk) { gate.graceAt = 0; return; }
        const c = curCfg();
        const isBan = banned();
        lq('[data-lpass]').style.display = isBan ? 'none' : 'flex';
        let msg = gate.msg;
        if (isBan) { msg = '⛔ Админ заблокировал тебя в клиенте.'; enforceBan(); }
        else if (!msg) msg = clan.key && c && clan.keyChk === c.chk ? 'Прошло 3 часа — введи пароль клана ещё раз' : 'Введи пароль клана';
        lq('[data-lmsg]').textContent = msg;
        lq('[data-lnote]').textContent = isBan ? 'Если это ошибка — напиши админу клана.'
          : !c && clan.polled ? 'Связи с настройками клана пока нет: пароль проверится, как только кто-то из клана будет онлайн.' : 'Пароль даёт админ клана. Спрашивается раз в 3 часа.';
        try { if (mv.open) openMap(false); if (ctl.on) setCtl(false); } catch {}
      }
      // заблокирован, а компаньоны работают — 2 минуты на ввод пароля, потом они уходят в наблюдение
      setInterval(() => {
        syncLock();
        if (!locked()) return;
        if (!cfg.enabled || cfg.parked) { gate.graceAt = 0; return; }
        if (!gate.graceAt) { gate.graceAt = Date.now(); toast('Введи пароль — через 2 минуты компаньоны уйдут в наблюдение'); }
        else if (Date.now() - gate.graceAt > 120000) { gate.graceAt = 0; parkHelpers(); }
      }, 5000);

      // ---------- админ: пароль клана и бан ----------
      async function publishCfg(p) {
        const env = await signP(p);
        await applyCfg(env, 0);
        const ok = await post({ v: 3, t: 'cfg', ...env }, 'cfg');
        if (!ok) toast('Не отправилось — нет связи с кланом');
        return ok;
      }
      async function setPassword(pass) {
        if (!isAdmin()) return false;
        pass = String(pass || '').trim();
        if (pass.length < 4) { toast('Пароль хотя бы из 4 символов'); return false; }
        const salt = b64u.enc(crypto.getRandomValues(new Uint8Array(16)));
        const raw = await deriveRaw(pass, salt);
        const now = Date.now();
        const ok = await publishCfg({ t: 'cfg', ver: now, ts: now, salt, chk: await chkOf(raw), adm: await encB(clan.adm.sec, te.encode(pass)), bans: (curCfg() && curCfg().bans) || [], by: myNick() });
        if (ok) toast('Пароль клана поставлен — игроки вводят его заново');
        return ok;
      }
      async function setBans(bans, note) {
        const c = curCfg();
        if (!isAdmin() || !c) { toast('Сначала поставь пароль клана'); return false; }
        const ok = await publishCfg({ ...c, ts: Date.now(), bans: bans.slice(-200), by: myNick() });
        if (ok && note) toast(note);
        return ok;
      }
      const banWait = new Map(); // cid → когда отправили бан (ждём подтверждение от его клиента)
      const banPlayer = async (id, nick, cid) => {
        const c = curCfg(); if (!c) return;
        const bans = (c.bans || []).filter((b) => b.id !== id && norm(b.nick) !== norm(nick));
        bans.push({ id: String(id || '').slice(0, 12), nick: String(nick || '').slice(0, 30), at: Date.now(), by: myNick() });
        if (cid) banWait.set(cid, Date.now()); // ждём ответ ещё до отправки — его клиент отвечает очень быстро
        const ok = await setBans(bans, `${nick} заблокирован`);
        if (!ok && cid) banWait.delete(cid);
        if (ok && cid) {
          await adminHelpers(cid, 'ban'); // прямая команда — доходит сразу
          setTimeout(() => { if (banWait.has(cid)) { banWait.delete(cid); toast(`${nick} не ответил — видимо, у него старая версия клиента. Бан сработает, как только он обновится и зайдёт`); } }, 10000);
        }
        return ok;
      };
      const unbanPlayer = (k) => { const c = curCfg(); if (!c) return; const b = (c.bans || [])[k]; if (!b) return; return setBans(c.bans.filter((_, i) => i !== k), `${b.nick || b.id} разблокирован`); };
      const genPass = () => { const W = ['krab', 'zub', 'luna', 'bact', 'chashka', 'ryba', 'virus', 'shar', 'petri', 'lis', 'volk', 'kot']; const r = crypto.getRandomValues(new Uint32Array(4)); return `${W[r[0] % W.length]}-${W[r[1] % W.length]}-${W[r[2] % W.length]}-${1000 + (r[3] % 9000)}`; };
      let adminEl = null;
      function openAdmin() {
        if (!isAdmin()) { toast('Только для админа'); return; }
        if (adminEl) adminEl.remove();
        adminEl = document.createElement('div');
        adminEl.className = 'modal';
        adminEl.innerHTML = `<div class="win" style="width:min(520px,95vw)"><h3>🛡 Админ клана <span class="muted" data-an></span></h3><div data-abody></div>
          <div class="row2" style="margin-top:12px"><button class="big" data-x style="padding:7px 0">Закрыть</button></div></div>`;
        wrap.appendChild(adminEl);
        adminEl.querySelector('[data-x]').onclick = () => { adminEl.remove(); adminEl = null; };
        adminEl.addEventListener('click', (e) => { if (e.target === adminEl) { adminEl.remove(); adminEl = null; } });
        renderAdmin();
      }
      const modeSel = (cid, i, cur, title) => `<select data-msel="${esc2(cid)}" data-mi="${i}" title="${esc2(title)}" style="background:#0a0c10;color:#e6ebf2;border:1px solid #2a2e36;border-radius:6px;font-size:11px;padding:1px 2px">${i ? `<option value="" ${cur ? '' : 'selected'}>как у всех</option>` : ''}${Object.entries(MODE_NAME).map(([k, v]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
      function renderAdmin() {
        if (!adminEl || !adminEl.isConnected) return;
        if (adminEl.contains(document.activeElement) && document.activeElement.matches('input, select')) return; // не мешаем печатать
        const c = curCfg();
        const when = (t) => { const d = new Date(Number(t)); return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };
        adminEl.querySelector('[data-an]').textContent = `· ты админ №${clan.adm ? clan.adm.n : '?'}`;
        const online = [...clan.who.entries()].filter(([, w]) => Date.now() - w.at < 11 * 60 * 1000);
        const bans = (c && c.bans) || [];
        adminEl.querySelector('[data-abody]').innerHTML = `
          <div class="lbl">Пароль клана</div>
          <div class="line" style="padding:6px 8px;background:#0a0c10;border-radius:7px">${c ? `<span>сейчас: <b style="color:#3ddc84;user-select:text">${esc2(clan.adminPass || '?')}</b></span><span class="muted">${esc2(c.by || '?')} · ${when(c.ver)}</span>` : '<span style="color:#ff7a7a">не задан — игроки не могут войти</span>'}</div>
          <div style="display:flex;gap:6px;margin-top:6px"><input type="text" data-np placeholder="новый пароль" maxlength="64" style="flex:1;min-width:0"><button class="sm" data-gen style="flex:none;width:auto;padding:0 10px" title="Придумать">🎲</button><button class="big" data-setp style="flex:none;width:auto;padding:6px 14px">Поставить</button></div>
          <div class="muted" style="font-size:11.5px">После смены все, кроме админов, вводят новый пароль. Игроки вводят пароль раз в 3 часа.</div>
          <div class="lbl">Компаньоны всех игроков (кроме админов):</div>
          <div style="display:flex;gap:6px"><button class="sm" data-hall="start" style="flex:1;padding:6px 0;background:#14532d;color:#fff">▶ Запустить всех</button><button class="sm" data-hall="stop" style="flex:1;padding:6px 0;background:#5a4a0a;color:#fff">■ Остановить всех</button><button class="sm" data-hall="close" style="flex:1;padding:6px 0;background:#3a1a1a;color:#fff">✕ Отключить всех</button></div>
          <div class="lbl">Режим всем компаньонам всех игроков: <select data-mall style="background:#0a0c10;color:#e6ebf2;border:1px solid #2a2e36;border-radius:6px;font-size:12px"><option value="">— выбрать —</option>${Object.entries(MODE_NAME).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="lbl">Онлайн с клиентом (${online.length})</div>
          <div class="who" style="max-height:220px">${online.length ? online.map(([cid, w]) => {
            const st = { run: '<span style="color:#3ddc84">🟢 играют</span>', park: '<span style="color:#ffb02e">🟡 в наблюдении</span>', off: '<span class="muted">⚫ выкл</span>' }[w.hs] || '<span class="muted">?</span>';
            const n = (w.hp || []).length || w.hn || 0;
            return `<div class="line" style="flex-wrap:wrap;gap:4px"><span><b>${esc2(w.nick)}</b> <span class="muted">${esc2(w.srv || 'в меню')} · ${esc2(w.did || '—')}</span>${w.adm ? ' <span style="color:#ffb02e">🛡 админ</span>' : ''}<br><span style="font-size:11.5px">компаньоны: ${st}${n ? ` · ${n}` : ''}</span></span>
              <span style="display:flex;gap:3px;flex-wrap:wrap">${modeSel(cid, 0, w.cm || 'feed', 'Режим всем его компаньонам')}${(w.hp || []).map((x) => `<span class="muted" style="font-size:11px">П${x.i}</span>${modeSel(cid, x.i, x.m || '', `Режим компаньона ${x.i}`)}`).join('')}</span>
              <span style="display:flex;gap:3px"><button class="sm" data-hc="start" data-to="${esc2(cid)}" title="Запустить его компаньонов" style="padding:2px 7px">▶</button><button class="sm" data-hc="stop" data-to="${esc2(cid)}" title="Остановить: отдадут массу и уйдут в наблюдение" style="padding:2px 7px">■</button><button class="sm" data-hc="close" data-to="${esc2(cid)}" title="Отключить совсем" style="padding:2px 7px">✕</button>${w.adm ? '' : `<button class="sm" data-ban="${esc2(cid)}" style="padding:2px 8px;background:#5a1a1a;color:#fff">⛔ Бан</button>`}</span></div>`;
          }).join('') : '<div class="muted">никого (кроме тебя)</div>'}</div>
          <div class="lbl">Заблокированы (${bans.length})</div>
          <div class="who" style="max-height:140px">${bans.length ? bans.map((b, k) => `<div class="line"><span><b>${esc2(b.nick || '—')}</b> <span class="muted">${esc2(b.id || '')} · ${esc2(b.by || '')} ${b.at ? when(b.at) : ''}</span></span><button class="sm" data-unban="${k}" style="padding:2px 8px">Разбанить</button></div>`).join('') : '<div class="muted">никого</div>'}</div>
          <div style="display:flex;gap:6px;margin-top:6px"><input type="text" data-bn placeholder="забанить по нику (если не онлайн)" maxlength="30" style="flex:1;min-width:0"><button class="sm" data-bnick style="flex:none;width:auto;padding:0 10px">⛔ Бан</button></div>
          <div class="muted" style="font-size:11.5px">Бан — по устройству и по нику: клиент у него закрывается. Надёжнее всего после бана ещё и сменить пароль.</div>`;
        const q = (s) => adminEl.querySelector(s);
        q('[data-gen]').onclick = () => { q('[data-np]').value = genPass(); };
        q('[data-setp]').onclick = async (e) => { e.currentTarget.disabled = true; await setPassword(q('[data-np]').value); renderAdmin(); };
        q('[data-bnick]').onclick = () => { const n = q('[data-bn]').value.trim(); if (n) banPlayer('', n); };
        adminEl.querySelectorAll('[data-ban]').forEach((b) => b.onclick = () => { const w = clan.who.get(b.dataset.ban); if (w && confirm(`Заблокировать ${w.nick} в клиенте?`)) banPlayer(w.did || '', w.nick, b.dataset.ban); });
        adminEl.querySelectorAll('[data-unban]').forEach((b) => b.onclick = () => unbanPlayer(Number(b.dataset.unban)));
        adminEl.querySelectorAll('[data-hc]').forEach((b) => b.onclick = () => adminHelpers(b.dataset.to, b.dataset.hc));
        adminEl.querySelectorAll('[data-msel]').forEach((sel) => { sel.onchange = () => adminHelpers(sel.dataset.msel, 'mode', { mode: sel.value, i: Number(sel.dataset.mi) || 0 }); sel.addEventListener('keydown', (e) => e.stopPropagation()); });
        { const ma = adminEl.querySelector('[data-mall]'); if (ma) ma.onchange = () => { if (ma.value) adminHelpers('*', 'mode', { mode: ma.value, i: 0 }); }; }
        adminEl.querySelectorAll('[data-hall]').forEach((b) => b.onclick = () => { const a = b.dataset.hall; if (a === 'close' && !confirm('Отключить компаньонов у всех игроков (кроме админов)?')) return; adminHelpers('*', a); });
        adminEl.querySelectorAll('input').forEach((el) => el.addEventListener('keydown', (e) => e.stopPropagation()));
      }
      // список «онлайн» и бан-лист обновляются сами
      setInterval(() => { if (adminEl && adminEl.isConnected) renderAdmin(); }, 3000);

      async function onClanMsg(m) {
        if (m.t === 'here') {
          if (m.cid === clan.cid) return;
          const hp = Array.isArray(m.hp) ? m.hp.slice(0, 4).map((x) => ({ i: Number(x.i) || 0, pid: Number(x.pid) || 0, nick: String(x.nick || '').slice(0, 20), m: String(x.m || '').slice(0, 10) })) : [];
          // новенький (зашёл / ввёл пароль) — отзываемся, чтобы он сразу увидел всех
          if (!clan.who.has(String(m.cid).slice(0, 12)) && m.why !== 'hi' && !clan.hiT) clan.hiT = setTimeout(() => { clan.hiT = 0; sayHere('hi'); }, 400 + Math.random() * 2500);
          clan.who.set(String(m.cid).slice(0, 12), { nick: String(m.nick || '?').slice(0, 20), srv: String(m.srv || '').slice(0, 40), at: Date.now(), lead: !!m.adm, adm: Number(m.adm) || 0, did: String(m.did || '').slice(0, 12), ctl: !!m.ctl, hp, hs: ['run', 'park', 'off'].includes(m.hs) ? m.hs : '', hn: Number(m.hn) || 0, ver: String(m.ver || '').slice(0, 12), cm: String(m.cm || '').slice(0, 10) });
          cpCache.at = 0;
          renderClan(); return;
        }
        if (m.t === 'bye') {
          if (m.why === 'banned' && banWait.has(String(m.cid))) { banWait.delete(String(m.cid)); toast(`✅ ${String(m.nick || 'Игрок').slice(0, 20)} заблокирован: компаньоны закрыты, клиент закрыт`); }
          clan.who.delete(String(m.cid)); cpCache.at = 0; renderClan(); renderAdmin(); return;
        }
        // --- управление компаньоном: команды адресные (to = кому) ---
        if (['take', 'took', 'deny', 'rc', 'rel', 'rcend'].includes(m.t)) { onRemote(m); return; }
        // --- 🌊 общий влив от любого в клане ---
        if (m.t === 'pour') {
          if (Math.abs(Date.now() - Number(m.ts)) > 60000 || Number(m.ts) <= (clan.lastPourTs || 0)) return;
          clan.lastPourTs = Number(m.ts);
          if (m.cid === clan.cid) return;
          try { window.__pdcPour && window.__pdcPour(!!m.on, String(m.by || '?').slice(0, 20)); } catch {}
          return;
        }
        // --- секретный чат клана ---
        if (m.t === 'chat') { if (m.cid !== clan.cid) addChat(String(m.nick || '?').slice(0, 20), String(m.text || '').slice(0, 200), false); return; }
        // --- приниматоры: выбрать может любой в клане ---
        if (m.t === 'feed') {
          if (Math.abs(Date.now() - Number(m.ts)) > 90000 || Number(m.ts) <= (clan.lastFeedTs || 0)) return;
          clan.lastFeedTs = Number(m.ts);
          const list = (Array.isArray(m.nicks) ? m.nicks : m.nick ? [m.nick] : []).map((n) => String(n).slice(0, 30)).filter(Boolean).slice(0, 8);
          applyFeed(list, String(m.by || '?').slice(0, 20), Number(m.ts));
          return;
        }
        // --- команды админа (подписанные): перенести всех, перекличка ---
        if (m.t !== 'S') return;
        const p = await verifyP(m);
        if (!p || !['move', 'ping', 'hctl', 'bait'].includes(p.t)) return;
        if (Math.abs(Date.now() - Number(p.ts)) > 90000 || Number(p.ts) <= clan.lastTs) return; // старое / повтор
        clan.lastTs = Number(p.ts);
        if (p.t === 'ping') { setTimeout(() => sayHere('ping'), 300 + Math.random() * 2500); return; }
        if (p.t === 'bait') { // 🎣 байт от админа — исполняют все, у кого включён «перенос клана»
          if (isAdmin() && p.by === myNick()) return;
          const bs = String(p.srv || '');
          if (bs && !/^[a-z0-9._-]{2,40}$/i.test(bs)) return;
          if (bs && cfg.cl_clanAllow === false) { toast(`${p.by || 'Админ'} зовёт байтить на ${bs} (перенос выключен у тебя)`); return; }
          doBait(bs, String(p.by || 'Админ').slice(0, 20));
          return;
        }
        if (p.t === 'hctl') { // админ включает / останавливает / отключает компаньонов игрока (или всех, кроме админов)
          if (p.to !== clan.cid && !(p.to === '*' && !isAdmin())) return;
          if (p.act === 'ban' && p.to === clan.cid) { gate.forceBan = true; gate.banDone = false; syncLock(); return; }
          if (p.act === 'mode' && MODE_NAME[p.mode] !== undefined || (p.act === 'mode' && p.mode === '' && p.i > 0)) {
            const i = Math.max(0, Math.min(4, Number(p.i) || 0));
            applyMode(p.mode, i);
            toast(`🛡 ${String(p.by || 'Админ').slice(0, 20)}: ${i ? `компаньону ${i}` : 'всем компаньонам'} — ${p.mode ? MODE_NAME[p.mode] : 'как у всех'}`);
            setTimeout(() => sayHere('mode'), 1200);
            return;
          }
          if (['start', 'stop', 'close'].includes(p.act)) remoteHelpers(p.act, String(p.by || 'Админ').slice(0, 20));
          return;
        }
        if (isAdmin() && p.by === myNick()) return;
        const srv = String(p.srv || '');
        if (!/^[a-z0-9._-]{2,40}$/i.test(srv)) return;
        if (srv === curServer()) { setTimeout(() => sayHere('move'), Math.random() * 2000); return; }
        if (cfg.cl_clanAllow === false) { toast(`${p.by || 'Админ'} зовёт на ${srv} (перенос выключен у тебя)`); return; }
        countdown(srv, String(p.by || 'Админ').slice(0, 20));
      }
      // переход на сервер: как кнопка «Играть» — тем же ником и паролем ника, что в игре
      function goServer(srv) {
        const c = mainConn();
        try {
          PD.primary.stores.connect.setState({ server: srv });
          PD.primary.ui.handleLoginRequest('player', { server: srv, nickName: c.nickname, password: c.password, color: c.color });
          try { uiStore().setMenuState(false); } catch {}
          toast('Переход на ' + srv + (cfg.enabled ? ' — компаньоны следом' : ''));
          setTimeout(() => sayHere('moved'), 4000);
          ensurePlaying(srv);
        } catch (e) { toast('Не получилось перейти: ' + (e && e.message || e)); }
      }
      // после переноса игра иногда оставляет в режиме наблюдения — как только подключились,
      // жмём «Играть» сами (до 4 попыток), пока не появится своя клетка
      function ensurePlaying(srv) {
        let tries = 0;
        const t0 = Date.now();
        const tick = () => {
          if (Date.now() - t0 > 20000 || tries >= 4) return;
          const net = PD.primary.net;
          if (net.wsServer !== srv) return; // ушли куда-то ещё — не мешаем
          if (net.isOpen() && PD.primary.app.ownedCells.length > 0) return; // уже в игре
          if (net.isOpen()) {
            tries++;
            const c = mainConn();
            try {
              const st = PD.primary.stores.session.getState();
              if (st.setLoginMode) st.setLoginMode('player');
              PD.primary.ui.handleLoginRequest('player', { server: srv, nickName: c.nickname, password: c.password, color: c.color });
              uiStore().setMenuState(false);
            } catch {}
          }
          setTimeout(tick, 2500);
        };
        setTimeout(tick, 2000);
      }
      function countdown(srv, by) {
        if (clan.pending) { clan.pending.el.remove(); clearInterval(clan.pending.t); }
        const el = document.createElement('div');
        el.className = 'ov';
        let n = 3;
        el.innerHTML = `<h3>${esc2(by)} зовёт клан</h3><div class="muted">сервер <b>${esc2(srv)}</b></div><div class="n" data-n>${n}</div>
          <div class="row2"><button class="sm" data-no>Отмена</button><button class="big" data-yes style="padding:6px 0">Сейчас</button></div>`;
        wrap.appendChild(el);
        const done = (go) => { clearInterval(t); el.remove(); clan.pending = null; if (go) goServer(srv); };
        const t = setInterval(() => { n--; if (n <= 0) done(true); else el.querySelector('[data-n]').textContent = n; }, 1000);
        el.querySelector('[data-no]').onclick = () => done(false);
        el.querySelector('[data-yes]').onclick = () => done(true);
        clan.pending = { el, t };
      }
      // перенести весь клан: ко мне (srv не задан) или на выбранный сервер (тогда и я иду туда)
      // ---------- админ управляет компаньонами игроков ----------
      function remoteHelpers(act, by) {
        if (act === 'start') {
          if (!cfg.slots.some((sl) => sl.on)) { toast(`🛡 ${by} хотел запустить твоих компаньонов, но они не настроены (✎ Ники)`); setTimeout(() => sayHere('hctl'), 800); return; }
          if (!cfg.enabled) { cfg.parked = false; cfg.enabled = true; saveCfg(); try { syncHelperCount(); } catch {} try { renderCards(); } catch {} }
          else if (cfg.parked) unparkHelpers();
          toast(`🛡 ${by} запустил твоих компаньонов`);
        } else if (act === 'stop') {
          if (cfg.enabled && !cfg.parked) parkHelpers();
          toast(`🛡 ${by} остановил твоих компаньонов — отдают массу и уходят в наблюдение`);
        } else if (act === 'close') {
          if (cfg.enabled) { cfg.parked = false; cfg.enabled = false; saveCfg(); [...helpers.keys()].forEach(stopHelper); try { renderCards(); } catch {} }
          toast(`🛡 ${by} отключил твоих компаньонов`);
        }
        lastTeam = ''; setTimeout(renderTeam, 50);
        setTimeout(() => sayHere('hctl'), 1500); // админ сразу видит новое состояние
      }
      let hctlTs = 0;
      async function adminHelpers(to, act, extra) {
        if (!isAdmin()) { toast('Только для админа'); return false; }
        hctlTs = Math.max(Date.now(), hctlTs + 1); // у каждой команды своё время — подряд не теряются
        const ok = await publish({ t: 'S', ...(await signP({ t: 'hctl', to, act, ts: hctlTs, by: myNick(), ...(extra || {}) })) });
        const what = { start: 'запуск', stop: 'остановка', close: 'отключение', ban: 'бан', mode: 'режим' }[act];
        if (act !== 'ban') toast(ok ? `${what} компаньонов: ${to === '*' ? 'все игроки' : (clan.who.get(to) || {}).nick || 'игрок'}` : 'Не отправилось — нет связи с кланом');
        return ok;
      }
      async function callAll(to) {
        const srv = to || curServer();
        if (!srv) { toast('Сначала зайди на сервер сам'); return; }
        if (!isAdmin()) { toast('Это может только админ'); return; }
        if (!/^[a-z0-9._-]{2,40}$/i.test(srv)) { toast('Неверное имя сервера'); return; }
        const ok = await publish({ t: 'S', ...(await signP({ t: 'move', srv, ts: Date.now(), by: myNick() })) });
        toast(ok ? `Перенос всех на ${srv}` : 'Не отправилось — нет связи с кланом');
        if (ok && srv !== curServer()) goServer(srv);
      }
      // ---- 🎣 БАЙТ: все игроки клана и все их компаньоны мгновенно — в наблюдение на один сервер ----
      async function baitAll(srv) {
        if (!isAdmin()) { toast('Это может только админ'); return; }
        if (srv && !/^[a-z0-9._-]{2,40}$/i.test(srv)) { toast('Неверное имя сервера'); return; }
        const ok = await publish({ t: 'S', ...(await signP({ t: 'bait', srv, ts: Date.now(), by: myNick() })) });
        toast(ok ? (srv ? `🎣 Байт: весь клан → ${srv} (наблюдение)` : '🎣 Байт выключен') : 'Не отправилось — нет связи с кланом');
        doBait(srv, myNick());
      }
      function doBait(srv, by) {
        if (!srv) { window.__pdcBait = false; toast(`🎣 ${by}: байт окончен — все в наблюдении, дальше сами`); return; }
        window.__pdcBait = true;
        clearTimeout(doBait.t); doBait.t = setTimeout(() => { window.__pdcBait = false; }, 10 * 60 * 1000); // сам выключится через 10 мин
        // компаньоны: если настроены — включаем в наблюдении (или сажаем в наблюдение работающих)
        try {
          if (cfg.slots.some((sl) => sl.on)) {
            if (!cfg.enabled) { cfg.parked = true; cfg.enabled = true; saveCfg(); try { syncHelperCount(); } catch {} try { renderCards(); } catch {} }
            else if (!cfg.parked) parkHelpers();
            window.__pdcBaitParked = true; // как только сам начнёшь играть — компаньоны сами вернутся в игру
          }
        } catch {}
        // сам — сразу наблюдателем на этот сервер (компаньоны следом, без очереди)
        try { PD.primary.stores.connect.setState({ server: srv }); PD.primary.ui.handleLoginRequest('spectate', { server: srv }); try { uiStore().setMenuState(false); } catch {} } catch {}
        toast(`🎣 ${by}: байт на ${srv} — ты и компаньоны в наблюдении`);
        setTimeout(() => sayHere('moved'), 3000);
      }
      // список серверов игры (+ где сейчас клан) для «Все на сервер…»
      let srvCache = { at: 0, list: [] };
      async function loadServers() {
        if (Date.now() - srvCache.at < 3 * 60 * 1000 && srvCache.list.length) return srvCache.list;
        const out = new Map();
        try {
          const j = await (await fetch('/api/getModesAndServers')).json();
          const walk = (o, mode, d) => {
            if (!o || typeof o !== 'object' || d > 6) return;
            if (typeof o.id === 'string' && (o['data-ip'] || o.value || o.autorun)) {
              if (/^[a-z0-9._-]{2,40}$/i.test(o.id) && o.serverstatus !== 'off') out.set(o.id, { id: o.id, name: String(o['data-name'] || o.id).slice(0, 40), mode: String(o.mode || mode || '').slice(0, 20), online: Number(o.online ?? o['data-nowplay']) || 0, max: Number(o['data-maxplay'] ?? o.connectlimit) || 0 });
              return;
            }
            for (const [k, v] of Object.entries(o)) walk(v, Array.isArray(o) ? mode : k, d + 1);
          };
          walk(j, '', 0);
        } catch {}
        srvCache = { at: Date.now(), list: [...out.values()].sort((x, y) => y.online - x.online) };
        return srvCache.list;
      }
      let moveWin = null;
      async function openMoveWin(kind) {
        if (!isAdmin()) { toast('Только для админа'); return; }
        if (moveWin) moveWin.remove();
        const bait = kind === 'bait';
        const m = moveWin = document.createElement('div');
        m.className = 'modal';
        m.innerHTML = `<div class="win" style="width:min(460px,95vw);max-height:90vh;overflow:auto">${bait ? `<h3>🎣 Байт — весь клан в наблюдение</h3>
          <div class="muted" style="font-size:12px">Нажми на сервер — все игроки клана с клиентом и ВСЕ их компаньоны СРАЗУ (без пауз) заходят туда наблюдателями. Онлайн сервера прыгает — их чекер срабатывает, а играть там никто не будет. Потом — на другой сервер, и так по кругу.</div>
          <div class="row2" style="margin-top:6px"><button class="big" data-bstop style="padding:6px 0">⏹ Стоп байт (все остаются в наблюдении, дальше сами)</button></div>` : '<h3>🌐 Перенести весь клан</h3>'}
          <div class="muted" style="font-size:12px">Нажми на сервер — весь клан (и ты) перейдёт туда через 3 секунды, сразу в игру. Компаньоны следом.</div>
          <div class="lbl">Где сейчас клан:</div><div class="chips" data-sclan></div>
          <div class="lbl">Все серверы:</div><div class="chips" data-sall><span class="muted">загружаю…</span></div>
          <div style="display:flex;gap:6px;margin-top:8px"><input type="text" data-sn placeholder="или имя сервера вручную" maxlength="40" style="flex:1;min-width:0"><button class="sm" data-sgo style="flex:none;width:auto;padding:0 12px">Перенести</button></div>
          <div class="row2" style="margin-top:12px"><button class="big" data-x style="padding:7px 0">Закрыть</button></div></div>`;
        wrap.appendChild(m);
        const q = (sel) => m.querySelector(sel);
        const close = () => { m.remove(); moveWin = null; };
        q('[data-x]').onclick = close;
        m.addEventListener('click', (e) => { if (e.target === m) close(); });
        const go = (srv) => { if (!srv) return; close(); if (bait) baitAll(srv); else callAll(srv); };
        if (q('[data-bstop]')) q('[data-bstop]').onclick = () => { close(); baitAll(''); };
        const cnt = new Map();
        cnt.set(curServer(), 1);
        for (const w of clan.who.values()) if (w.srv) cnt.set(w.srv, (cnt.get(w.srv) || 0) + 1);
        cnt.delete(''); cnt.delete(undefined); cnt.delete(null);
        const chipS = (srv, label, on) => `<button class="chip ${srv === curServer() ? 'on' : ''}" data-srv="${esc2(srv)}" title="${esc2(srv)}">${esc2(label || srv)}${cnt.get(srv) ? ` <span style="color:#3ddc84">👥${cnt.get(srv)}</span>` : ''}${on != null ? ` <span class="muted">${on}</span>` : ''}</button>`;
        q('[data-sclan]').innerHTML = [...cnt.keys()].map((x) => chipS(x)).join('') || '<span class="muted">никто не на сервере</span>';
        const bind = () => m.querySelectorAll('[data-srv]').forEach((b) => b.onclick = () => go(b.dataset.srv));
        bind();
        q('[data-sn]').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') q('[data-sgo]').click(); });
        q('[data-sgo]').onclick = () => go(q('[data-sn]').value.trim());
        const list = await loadServers();
        if (!m.isConnected) return;
        const draw = () => {
          const f = norm(q('[data-sn]').value || '');
          const shown = list.filter((x) => !f || norm(x.id).includes(f) || norm(x.name).includes(f) || norm(x.mode).includes(f));
          const byMode = new Map();
          for (const x of shown) { if (!byMode.has(x.mode)) byMode.set(x.mode, []); byMode.get(x.mode).push(x); }
          const groups = [...byMode.entries()].sort((a2, b2) => b2[1].reduce((t, x) => t + x.online, 0) - a2[1].reduce((t, x) => t + x.online, 0));
          q('[data-sall]').innerHTML = list.length
            ? (groups.length ? groups.map(([md, xs]) => `<div style="width:100%;margin-top:4px" class="muted">${esc2(md || '—')}</div>` + xs.slice(0, f ? 40 : 12).map((x) => chipS(x.id, x.name, x.online)).join('')).join('') : '<span class="muted">не найдено — можно вписать id и «Перенести»</span>')
            : '<span class="muted">список не загрузился — впиши имя сервера вручную</span>';
          bind();
        };
        q('[data-sn]').placeholder = 'поиск сервера или id вручную';
        q('[data-sn]').addEventListener('input', draw);
        draw();
      }
      async function rollCall() {
        if (!isAdmin()) return;
        const ok = await publish({ t: 'S', ...(await signP({ t: 'ping', ts: Date.now(), by: myNick() })) });
        toast(ok ? 'Перекличка: смотрю, кто где' : 'Не отправилось — нет связи с кланом');
      }
      // ---------- приниматоры (можно несколько): все компаньоны клана кормят и колют их ----------
      const recvs = () => (Array.isArray(cfg.clanFeed) ? cfg.clanFeed : cfg.clanFeed ? [cfg.clanFeed] : []);
      const isRecv = (n) => recvs().some((x) => norm(x) === norm(n));
      function applyFeed(list, by, ts) {
        const prev = recvs().map(norm).join(',');
        cfg.clanFeed = list; cfg.clanFeedBy = by; cfg.clanFeedAt = ts || Date.now(); saveCfg();
        helpers.forEach((h) => { h.feedPartId = null; h.plan = null; h.allTarget = null; h.recvNick = ''; h.recvAt = 0; });
        if (prev !== list.map(norm).join(',')) addChat('', list.length ? `${by}: принимают ${list.join(', ')} — все компаньоны клана кормят и колют ${list.length > 1 ? 'их' : 'его'}` : `${by} снял приниматоров — каждый кормит себя`, true);
        lastClan = ''; renderClan(); try { syncPop(); } catch {}
      }
      async function setClanFeed(list) {
        list = (Array.isArray(list) ? list : list ? [list] : []).map((n) => String(n || '').trim().slice(0, 30)).filter(Boolean);
        list = list.filter((n, i) => list.findIndex((x) => norm(x) === norm(n)) === i).slice(0, 8);
        const ts = Date.now();
        clan.lastFeedTs = ts;
        const ok = await publish({ t: 'feed', nicks: list, ts, by: myNick(), cid: clan.cid });
        applyFeed(list, myNick(), ts);
        if (!ok) toast('Нет связи с кланом — приниматоры только у тебя');
      }
      const toggleRecv = (n) => setClanFeed(isRecv(n) ? recvs().filter((x) => norm(x) !== norm(n)) : [...recvs(), n]);
      // ---------- секретный чат клана ----------
      const chatLog = [];
      function addChat(nick, text, sys) {
        chatLog.push({ nick, text, sys, me: nick === myNick() && !sys, at: Date.now() });
        if (chatLog.length > 60) chatLog.shift();
        const box = $c('[data-chat]'); if (!box) return;
        box.innerHTML = chatLog.map((x) => x.sys ? `<div class="m sys">${esc2(x.text)}</div>` : `<div class="m ${x.me ? 'me' : ''}"><b>${esc2(x.nick)}:</b> ${esc2(x.text)}</div>`).join('');
        box.scrollTop = box.scrollHeight;
      }
      async function sendChat(text) {
        text = String(text || '').trim().slice(0, 200);
        if (!text) return;
        addChat(myNick(), text, false);
        const ok = await publish({ t: 'chat', nick: myNick(), text, cid: clan.cid, ts: Date.now() });
        if (!ok) addChat('', 'не отправилось — нет связи', true);
      }
      // «я тут»: при смене сервера, при смене компаньонов (не чаще раза в 4 с) и раз в 5 минут
      // (у ntfy.sh лимит ~250 сообщений в день с одного адреса — поэтому не чаще)
      setInterval(() => {
        if (!clan.ok) return;
        const srv = curServer(), now = Date.now();
        const hp = JSON.stringify(helpersInfo()) + (cfg.enabled ? (cfg.parked ? 'p' : 'r') : 'o'); // + запущены / в наблюдении / выкл
        if ((srv !== clan.lastSrv || hp !== clan.lastHp) && now - clan.lastHere > 4000) sayHere('chg');
        else if (now - clan.lastHere > 5 * 60 * 1000) sayHere('tick');
        for (const [k, v] of clan.who) if (now - v.at > 11 * 60 * 1000) clan.who.delete(k);
        renderClan();
      }, 2000);

      // ---------- управление компаньоном клана (один за раз, до его смерти) ----------
      // У хозяина: h.remote = { by, byNick } — компаньон слушается только этого игрока.
      function onRemote(m) {
        if (m.to !== clan.cid) return;
        const i = Number(m.i) || 0;
        const h = helpers.get(HELPER_BASE_ID + i);
        if (m.t === 'take') {
          if (!h || h.status !== 'alive') return publish({ t: 'deny', to: m.by, cid: clan.cid, i, why: 'не в игре', ts: Date.now() });
          if (cfg.cl_allowCtl === false) return publish({ t: 'deny', to: m.by, cid: clan.cid, i, why: 'хозяин запретил', ts: Date.now() });
          if (h.remote && h.remote.by !== m.by) return publish({ t: 'deny', to: m.by, cid: clan.cid, i, why: `уже управляет ${h.remote.byNick}`, ts: Date.now() });
          h.remote = { by: String(m.by), byNick: String(m.byNick || '?').slice(0, 20), at: Date.now() };
          h.route = null;
          toast(`«${h.remote.byNick}» управляет твоим П${i}`);
          return publish({ t: 'took', to: m.by, cid: clan.cid, i, ts: Date.now() });
        }
        if (m.t === 'rc' || m.t === 'rel') {
          if (!h || !h.remote || h.remote.by !== m.by) return;
          if (m.t === 'rel') { h.remote = null; h.route = null; toast(`П${i} снова твой`); return; }
          const x = Number(m.x), y = Number(m.y);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !h.session) return;
          const net = h.session.net;
          if (m.k === 'go') h.route = [{ x, y }];
          else if (m.k === 'split') { net.sendMouseMove(Math.floor(x), Math.floor(y)); net.sendSplit(); h.manualUntil = performance.now() + 450; }
          else if (m.k === 'ej') { const n = Math.max(1, Math.min(12, Number(m.n) || 1)); net.sendMouseMove(Math.floor(x), Math.floor(y)); for (let j = 0; j < n; j++) setTimeout(() => { try { net.sendMouseMove(Math.floor(x), Math.floor(y)); net.sendEject(); } catch {} }, j * 55); h.manualUntil = performance.now() + n * 55 + 300; }
          return;
        }
        // ответы для того, кто управляет
        if (m.t === 'took') { if (ctl.remote && ctl.remote.cid === m.cid && ctl.remote.i === i) { ctl.remote.granted = true; toast(`Управляешь: ${ctl.remote.owner} · П${i}`); } return; }
        if (m.t === 'deny') { if (ctl.remote && ctl.remote.cid === m.cid && ctl.remote.i === i) { toast(`Не дали управлять: ${m.why || 'нет'}`); ctl.remote = null; } return; }
        if (m.t === 'rcend') { if (ctl.remote && ctl.remote.cid === m.cid && ctl.remote.i === i) { toast('Компаньон умер — управление закончилось'); ctl.remote = null; } }
      }
      // хозяин: умер компаньон под чужим управлением — управление кончается (только на одну жизнь)
      setInterval(() => {
        helpers.forEach((h) => {
          if (h.remote && h.status !== 'alive') {
            publish({ t: 'rcend', to: h.remote.by, cid: clan.cid, i: h.index, ts: Date.now() });
            h.remote = null; h.route = null;
          }
        });
      }, 400);

      let lastClan = '';
      // панель справа внизу: кто в клане (клиент) и где, приниматор (клик по нику), секретный чат
      function renderClan() {
        const srv = curServer();
        const me = { cid: clan.cid, nick: myNick(), srv, lead: isAdmin(), hp: helpersInfo(), self: true };
        const list = [me, ...[...clan.who.entries()].map(([cid, w]) => ({ cid, ...w }))]
          .sort((a, b) => (b.srv === srv) - (a.srv === srv) || (a.self ? -1 : b.self ? 1 : a.nick.localeCompare(b.nick)));
        const mqs = (clan.mq || []).map((c) => (c.ok ? 1 : 0)).join('');
        const key = JSON.stringify([clan.ok, mqs, isAdmin(), locked(), srv, cfg.clanFeed, cfg.cl_clanOpen, list.map((w) => [w.nick, w.srv, (w.hp || []).length, w.lead])]);
        if (key === lastClan) return;
        lastClan = key;
        const pnl = $c('#pdc-clanp');
        try { syncPop(); } catch {}
        pnl.classList.toggle('min', cfg.cl_clanOpen === false);
        $c('[data-car]').textContent = cfg.cl_clanOpen === false ? '▲' : '▼';
        $c('[data-cled]').className = 'led ' + (clan.ok ? 'ok' : 'bad');
        const here = list.filter((w) => srv && w.srv === srv).length;
        $c('[data-ctitle]').textContent = `Клан · ${list.length} онлайн${srv ? ` · тут ${here}` : ''}`;
        // состояние связи: к каким серверам клана подключены + версия (для проверки «два разных мира»)
        const names = (clan.mq || []).map((c) => `${/emqx/.test(c.url) ? 'EMQX' : /hivemq/.test(c.url) ? 'HiveMQ' : c.url} ${c.ok ? '✓' : '✗'}`).join(' · ');
        $c('[data-cstat]').innerHTML = clan.ok
          ? `<span style="color:#3ddc84">🟢 связь есть</span> <span class="muted">(${names}) · v${VERSION}</span>`
          : `<span style="color:#ff6b6b">🔴 нет связи с кланом</span> <span class="muted">(${names || 'подключаюсь…'}) · v${VERSION}</span><br><span class="muted">Если долго так — VPN/провайдер закрывает порты 8084 и 8884. Выключи VPN или смени сервер VPN.</span>`;
        const rl = recvs();
        $c('[data-recv]').innerHTML = rl.length
          ? `<div class="line"><span>🎯 Принима${rl.length > 1 ? 'ют' : 'ет'}: <b style="color:#ffb02e">${rl.map(esc2).join(', ')}</b></span><span style="display:flex;gap:4px"><button class="sm" data-feedwin style="padding:2px 7px" title="Выбрать приниматоров">✎</button><button class="sm" data-unrc style="padding:2px 8px">снять</button></span></div><div class="muted" style="font-size:11px">выбрал ${esc2(cfg.clanFeedBy || '?')} · компаньоны клана кормят и колют ${rl.length > 1 ? 'их (делятся между ними)' : 'его'}</div>`
          : `<div class="line"><span class="muted" style="font-size:11.5px">Клик по нику — <b>приниматор</b> (можно несколько): компаньоны всех в клане кормят и колют его.</span><button class="sm" data-feedwin style="padding:2px 7px;flex:none" title="Выбрать любого игрока">✎</button></div>`;
        $c('[data-plist]').innerHTML = list.map((w) => {
          const isR = isRecv(w.nick);
          const at = w.srv === srv && srv ? '<span class="here">✓ тут</span>' : `<span class="muted">${esc2(w.srv || 'в меню')}</span>`;
          return `<div class="pl ${isR ? 'rc' : ''}" data-pn="${esc2(w.nick)}" title="${isR ? 'Нажми ещё раз — убрать из приниматоров' : 'Добавить в приниматоры'}"><span>${isR ? '🎯' : w.lead ? '🛡' : '·'}</span><span class="nk">${esc2(w.nick)}${w.self ? ' <span class="muted">(ты)</span>' : ''}${(w.hp || []).length ? ` <span class="muted">+${w.hp.length}</span>` : ''}${!w.self && w.ver && w.ver !== VERSION ? ` <span style="color:#ff9f43" title="У него другая версия клиента">v${esc2(w.ver)}</span>` : ''}</span>${at}</div>`;
        }).join('');
        $c('[data-admrow]').innerHTML = isAdmin() ? `<div class="row2" style="margin-top:5px"><button class="big gold" data-call2 style="padding:6px 0;font-size:12.5px" ${srv && clan.ok ? '' : 'disabled'} title="Весь клан — на твой сервер">⚡ Все ко мне</button><button class="sm" data-movew style="padding:6px 0" title="Выбрать сервер — весь клан и ты переходите туда">🌐 На сервер…</button></div>` : '';
        if ($c('[data-call2]')) $c('[data-call2]').onclick = (e) => { e.currentTarget.blur(); callAll(); };
        if ($c('[data-movew]')) $c('[data-movew]').onclick = (e) => { e.currentTarget.blur(); openMoveWin(); };
        $c('[data-lead]').innerHTML = isAdmin() ? `<div class="row2"><button class="big gold" data-call style="padding:6px 0;font-size:12.5px" ${srv && clan.ok ? '' : 'disabled'}>⚡ Все ко мне</button><button class="sm" data-movew2 style="flex:none;padding:6px 10px" title="Все на выбранный сервер">🌐</button><button class="sm" data-baitw style="flex:none;padding:6px 10px" title="🎣 Байт: весь клан и все компаньоны — сразу в наблюдение на выбранный сервер">🎣</button><button class="sm" data-admin style="flex:none;padding:6px 10px">🛡 Админ</button></div>` : '';
        const q = (sel) => pnl.querySelector(sel);
        if (q('[data-unrc]')) q('[data-unrc]').onclick = (e) => { e.stopPropagation(); setClanFeed([]); };
        if (q('[data-feedwin]')) q('[data-feedwin]').onclick = (e) => { e.stopPropagation(); e.currentTarget.blur(); openFeedWin(); };
        if (q('[data-call]')) q('[data-call]').onclick = (e) => { e.currentTarget.blur(); callAll(); };
        if (q('[data-movew2]')) q('[data-movew2]').onclick = (e) => { e.currentTarget.blur(); openMoveWin(); };
        if (q('[data-baitw]')) q('[data-baitw]').onclick = (e) => { e.currentTarget.blur(); openMoveWin('bait'); };
        if (q('[data-admin]')) q('[data-admin]').onclick = (e) => { e.currentTarget.blur(); openAdmin(); };
        pnl.querySelectorAll('[data-pn]').forEach((el) => el.onclick = () => toggleRecv(el.dataset.pn));
      }
      const placeModes = () => { const r = $c('#pdc-clanp').getBoundingClientRect(); $c('#pdc-modes').style.bottom = Math.round(innerHeight - r.top + 6) + 'px'; };
      setInterval(placeModes, 500); setTimeout(placeModes, 50);
      $c('[data-togc]').onclick = () => { cfg.cl_clanOpen = cfg.cl_clanOpen === false; saveCfg(); lastClan = ''; renderClan(); };
      // Enter — отправить и отпустить поле (как чат игры), Esc — просто отпустить
      $c('[data-cin]').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); sendChat(e.target.value); e.target.value = ''; e.target.blur(); }
        else if (e.key === 'Escape') e.target.blur();
      });
      addChat('', 'Секретный чат клана — видят только те, у кого клиент.', true);

      // ---------- счётчик рекорда (вверху по центру) ----------
      const hud = document.createElement('div');
      hud.id = 'pdc-hud';
      Object.assign(hud.style, { position: 'fixed', left: '50%', top: '6px', transform: 'translateX(-50%)', zIndex: 9996, background: 'rgba(10,12,16,.85)', border: '1px solid #23262d', borderRadius: '9px', padding: '4px 12px', font: '600 12.5px system-ui,sans-serif', color: '#e6ebf2', pointerEvents: 'none', whiteSpace: 'nowrap', display: 'none' });
      document.body.appendChild(hud);
      const recStart = { nick: '', at: 0 };
      setInterval(() => {
        const on = cfg.cl_hud !== false && curServer() && !mv.open;
        if (!on) { hud.style.display = 'none'; return; }
        const rl = recvs();
        const nicks = rl.length ? rl : [myNick()];
        const rkey = nicks.map(norm).join(',');
        if (recStart.nick !== rkey) { recStart.nick = rkey; recStart.at = rl.length && cfg.clanFeedAt ? cfg.clanFeedAt : Date.now(); }
        // клетки приниматора: свои — из твоего окна; чужие — из общего снимка (если есть компаньоны) или из твоего окна
        const app0 = PD.primary.app;
        const mass0 = (c) => { let m = 0; try { m = app0._getCellMass(c); } catch {} return m > 0 ? m : Math.round(c.r * c.r / 100); };
        const fmtM = (m) => (m >= 1e6 ? (m / 1e6).toFixed(2) + 'M' : m >= 1000 ? Math.round(m / 1000) + 'к' : String(Math.round(m)));
        const parts = nicks.slice(0, 4).map((nick) => {
          let cells = [];
          if (norm(nick) === norm(myNick())) cells = app0.ownedCells.map((id) => app0.cellsByID && app0.cellsByID.get && app0.cellsByID.get(id)).filter(Boolean).map((c) => ({ mass: mass0(c) }));
          else {
            cells = targetCells(norm(nick));
            if (!cells.length) for (const c of app0.cells || []) if (c && c.cellType === 'playerCell' && norm(nickOf(app0, c)) === norm(nick)) cells.push({ mass: mass0(c) });
          }
          let mass = 0, full = 0; for (const c of cells) { mass += c.mass; if (isCapped(c)) full++; }
          const one = nicks.length === 1;
          return `<b style="color:#ffb02e">${esc2(nick)}</b> ${cells.length ? fmtM(mass) : '— не видно'}${one ? ` · частей ${cells.length}` : ''}${full ? ` <span style="color:#ff6b6b">(в лимите ${full})</span>` : ''}`;
        });
        const srv = curServer();
        const here = [...clan.who.values()].filter((w) => w.srv === srv).length + 1;
        const t = Math.floor((Date.now() - recStart.at) / 1000);
        hud.innerHTML = `🎯 ${parts.join(' · ')}${nicks.length > 4 ? ` +${nicks.length - 4}` : ''} · клан тут ${here} · ⏱ ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
        hud.style.display = 'block';
      }, 500);

      // ---------- строка сервера (как в обычном клиенте): онлайн, аптайм, масса карты, еда, вирусы, твоя масса ----------
      // Данные шлёт сам сервер раз в секунду — берём их у игры (debugMetrics.updateServerData).
      const srvBar = document.createElement('div');
      srvBar.id = 'pdc-srv';
      Object.assign(srvBar.style, { position: 'fixed', left: '50%', top: '6px', transform: 'translateX(-50%)', zIndex: 9996, background: 'rgba(10,12,16,.8)', border: '1px solid #23262d', borderRadius: '8px', padding: '3px 10px', font: '600 12px system-ui,sans-serif', color: '#9fb4d8', whiteSpace: 'nowrap', pointerEvents: 'none', display: 'none' });
      document.body.appendChild(srvBar);
      let srvStat = null;
      const hookSrv = () => {
        try {
          const n = PD.primary.net, dm = n && n.debugMetrics;
          if (!dm || dm.__pdcHook || typeof dm.updateServerData !== 'function') return;
          const orig = dm.updateServerData;
          dm.updateServerData = function (d) { try { srvStat = { ...d, at: Date.now(), srv: n.wsServer }; } catch {} return orig.apply(this, arguments); };
          dm.__pdcHook = 1;
        } catch {}
      };
      const nfmt = (v) => Math.round(Number(v) || 0).toLocaleString('ru-RU');
      const upFmt = (u) => { const m = /^(\d+):(\d+)$/.exec(String(u || '')); return m ? (Number(m[1]) ? `${Number(m[1])} ч ${Number(m[2])} мин` : `${Number(m[2])} мин`) : String(u || '—'); };
      let srvInfo = { id: '', name: '', max: 0 };
      setInterval(async () => {
        hookSrv();
        const srv = curServer();
        const fresh = srvStat && Date.now() - srvStat.at < 6000 && srvStat.srv === PD.primary.net.wsServer;
        if (cfg.cl_srvbar === false || !srv || !fresh || mv.open) { srvBar.style.display = 'none'; return; }
        const id = decodeURIComponent(String(srv));
        if (srvInfo.id !== id) { srvInfo = { id, name: id, max: 0 }; try { const it = (await loadServers()).find((x) => x.id === id); if (it) srvInfo = { id, name: it.name, max: it.max }; } catch {} }
        const app0 = PD.primary.app, ss = PD.primary.net.serverSettings || {};
        let my = 0, n = 0;
        try { for (const cid of app0.ownedCells) { const c = app0.cellsByID && app0.cellsByID.get && app0.cellsByID.get(cid); if (!c) continue; let m = 0; try { m = app0._getCellMass(c); } catch {} my += m > 0 ? m : Math.round(c.r * c.r / 100); n++; } } catch {}
        const lim = Number(ss.playerMaxMass) || 0, maxC = Number(ss.playerMaxCells) || 0;
        const st = srvStat;
        srvBar.innerHTML = `<b style="color:#cfe0ff">${esc2(srvInfo.name)}</b> · ${st.onlineStats}${srvInfo.max ? '/' + srvInfo.max : ''} онлайн · аптайм ${esc2(upFmt(st.serverUpTime))} · масса карты ${nfmt(st.totalMass)} · еда ${nfmt(st.totalFoodMass)} · вирусы ${nfmt(st.totalVirus)}`
          + (n ? ` · <b style="color:#3ddc84">твоя масса ${nfmt(my)}</b> (${n}${maxC ? '/' + maxC : ''} ч.)` : '') + (lim ? ` · лимит ${nfmt(lim)}` : '');
        srvBar.style.top = hud.style.display === 'block' ? (hud.offsetHeight + 10) + 'px' : '6px';
        srvBar.style.display = 'block';
      }, 500);

      // ================= ОБЗОР (Tab): всё, что видят ты и компаньоны, на одной карте =================
      // Каждое окно (ты + до 4 компаньонов) получает от сервера своё окно обзора; здесь они склеены.
      // Мышью тянем карту, колесом — зум, двойной клик — к себе, Tab/Esc — закрыть.
      const mapCv = document.createElement('canvas');
      mapCv.id = 'pdc-map';
      Object.assign(mapCv.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', zIndex: '9998', display: 'none', cursor: 'grab', background: '#000' });
      document.body.appendChild(mapCv);
      const mctx = mapCv.getContext('2d');
      const mv = { open: false, x: 8500, y: 8500, s: 0.05, drag: null, raf: 0, follow: true };
      const cellXY = (c) => ({ x: Number.isFinite(c.nx) ? c.nx : c.x, y: Number.isFinite(c.ny) ? c.ny : c.y, r: Number.isFinite(c.nr) && c.nr > 0 ? c.nr : c.r });
      const sessionsForMap = () => {
        const out = [{ s: PD.primary, who: 0 }];
        if (PD.sessions.has(2)) out.push({ s: PD.sessions.get(2), who: 0 });
        helpers.forEach((h) => { if (h.session && h.session.net.isOpen && h.session.net.isOpen()) out.push({ s: h.session, who: h.index }); });
        scouts.forEach((sc) => { if (sc.session && sc.session.net.isOpen && sc.session.net.isOpen()) out.push({ s: sc.session, who: -1 }); });
        return out;
      };

      // ---------- наблюдатели-сканеры: свободные окна в режиме «Наблюдать» бегают окном по карте ----------
      // Окно наблюдателя большое (на карте 20К ≈ полкарты в ширину) и двигается курсором.
      // Берут только свободные окна: всего окон не больше 5 (ты + компаньоны + наблюдатели).
      const SCOUT_BASE = 20;
      const scouts = new Map(); // id -> { id, k, session, canvas, server, at, tile, rejected }
      const helpersWanted = () => (cfg.enabled ? Math.min(cfg.helpers, cfg.slots.filter((x) => x.on).length) : 0);
      const scoutsAllowed = () => Math.max(0, Math.min(Number(cfg.cl_scouts) || 0, MAX_WINDOWS - (PD.sessions.has(2) ? 2 : 1) - helpersWanted()));
      function stopScout(sc) {
        try { if (PD.activeSession === sc.session) PD.selectSession(1); } catch {}
        try { PD.destroySession(sc.session); } catch {}
        PD.sessions.delete(sc.id);
        try { PD.bridge.remove(sc.session.stores); } catch {}
        try { sc.canvas.remove(); } catch {}
        scouts.delete(sc.id);
      }
      function startScout(k) {
        const id = SCOUT_BASE + k;
        if (scouts.has(id) || PD.sessions.has(id)) return;
        const canvas = makeCanvas(id);
        const session = PD.createSession(id, canvas);
        session.net.proxySource = PD.primary.net;
        patchRender(session);
        const sc = { id, k, session, canvas, server: '', at: performance.now(), tile: -1, tileAt: 0, ready: false, opened: 0, fails: 0 };
        session.ready.then(() => { sc.ready = true; }).catch(() => {});
        scouts.set(id, sc);
      }
      // сетка «плиток», по которым бегают наблюдатели (размер — по окну, которое реально присылает сервер)
      const scoutSpan = { w: 0, h: 0 };
      function measureSpan(sc) {
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, n = 0;
        for (const f of sc.session.app.foodByID.values()) { const x = f.nx ?? f.x, y = f.ny ?? f.y; if (!Number.isFinite(x)) continue; n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        if (n > 40) { scoutSpan.w = Math.max(scoutSpan.w * 0.8, x1 - x0); scoutSpan.h = Math.max(scoutSpan.h * 0.8, y1 - y0); }
      }
      let lastScoutStart = 0;
      setInterval(() => {
        // наблюдатели нужны только для карты: включаются, когда карта/управление открыты, и уходят через минуту после
        const mapUsed = !locked() && (typeof mv !== 'undefined' && mv.open) || (typeof ctl !== 'undefined' && ctl.on) || Date.now() - (window.__pdcMapClosedAt || 0) < 60000;
        const want = mapUsed && Number(cfg.cl_scouts) > 0 ? scoutsAllowed() : 0;
        const srv = curServer();
        // лишние — убрать
        for (const sc of [...scouts.values()]) if (sc.k > want || !srv) stopScout(sc);
        if (!srv) return;
        const now = performance.now();
        for (let k = 1; k <= want; k++) if (!scouts.has(SCOUT_BASE + k) && now - lastScoutStart > 2500) { startScout(k); lastScoutStart = now; break; }
        const B = PD.primary.net.border;
        // остановленные компаньоны (сидят в наблюдении) тоже работают «глазами» для карты Tab
        const parked = [...helpers.values()].filter((h) => h.status === 'parked' && h.session && h.session.net.isOpen && h.session.net.isOpen())
          .map((h) => { if (!h.scan) h.scan = { session: h.session, server: srv, ready: true, tile: -1, tileAt: 0, fails: 0, parked: true }; h.scan.session = h.session; h.scan.server = srv; return h.scan; });
        const live = [...scouts.values()].filter((x) => x.ready).concat(parked);
        for (const sc of live) {
          const net = sc.session.net;
          if (sc.fails >= 3) continue; // сервер не пускает — не долбим
          if (sc.server !== srv) {
            sc.server = srv; sc.opened = now;
            try { sc.session.stores.connect.setState({ server: srv }); sc.session.ui.handleLoginRequest('spectate', { server: srv }); } catch {}
            continue;
          }
          if (!(net.isOpen && net.isOpen())) { if (now - sc.opened > 12000) { sc.fails++; sc.server = ''; } continue; }
          if (!B || !(B.width > 0)) continue;
          measureSpan(sc);
          const sw = Math.max(3000, (scoutSpan.w || B.width * 0.5) * 0.85), shh = Math.max(2500, (scoutSpan.h || B.height * 0.3) * 0.85);
          const cols = Math.max(1, Math.ceil(B.width / sw)), rows = Math.max(1, Math.ceil(B.height / shh));
          const tiles = [];
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) tiles.push({ x: B.left + B.width * (c + 0.5) / cols, y: B.top + B.height * (r + 0.5) / rows });
          const mine = tiles.filter((_, i) => i % live.length === live.indexOf(sc));
          if (!mine.length) continue;
          // хватает окон на всю карту — стоят; не хватает — по очереди обходят свои плитки
          if (now - sc.tileAt > (mine.length > 1 ? 1600 : 4000)) { sc.tile = (sc.tile + 1) % mine.length; sc.tileAt = now; }
          const t = mine[Math.max(0, sc.tile) % mine.length];
          try { net.sendMouseMove(Math.round(t.x), Math.round(t.y)); } catch {}
        }
      }, 400);
      const memo = { cells: new Map(), food: new Map(), at: 0 };
      // память: то, что кто-то видел недавно, держим ~10 с и рисуем бледнее (наблюдатели уже ушли дальше)
      function collect() {
        const now = performance.now();
        if (now - memo.at < 120 && memo.live) return memo.live;
        memo.at = now;
        const live = collectLive();
        for (const [id, c] of live.cells) memo.cells.set(id, { ...c, seen: now });
        for (const [id, f] of live.food) memo.food.set(id, { ...f, seen: now });
        for (const [id, c] of memo.cells) if (now - c.seen > 12000 || (live.mine.has(id) && !live.cells.has(id))) memo.cells.delete(id);
        for (const [id, f] of memo.food) if (now - f.seen > 12000) memo.food.delete(id);
        if (memo.food.size > 8000) { let n = memo.food.size - 8000; for (const id of memo.food.keys()) { if (n-- <= 0) break; memo.food.delete(id); } }
        memo.live = { cells: memo.cells, food: memo.food, mine: live.mine, liveIds: live.cells, now };
        return memo.live;
      }
      function collectLive() {
        const cells = new Map(), food = new Map(), mine = new Map(); // id -> кто (0 = ты, 1..4 = П)
        const cp = clanPids(); // id игрока → компаньон клана
        for (const { s, who } of sessionsForMap()) {
          const app = s.app; if (!app) continue;
          for (const id of app.ownedCells || []) mine.set(id, who);
          const arr = app.cells instanceof Map ? app.cells.values() : (app.cells || []);
          for (const c of arr) {
            if (!c || (c.cellType !== 'playerCell' && c.cellType !== 'virusCell')) continue;
            const prev = cells.get(c.id);
            if (prev && (prev.updated || 0) >= (c.updated || 0)) continue;
            const p = cellXY(c);
            let nick = '';
            try { nick = (app.playerNicks && app.playerNicks.get(c.playerId ?? c._playerId)) || c._mainName || c._name || ''; } catch {}
            let mass = 0; try { mass = app._getCellMass(c); } catch {} if (!(mass > 0)) mass = Math.round(p.r * p.r / 100);
            const pid = c.playerId ?? c._playerId;
            const ch = cp.get(pid);
            cells.set(c.id, { ...p, id: c.id, virus: c.cellType === 'virusCell', nick, mass, updated: c.updated || 0, clanH: ch ? { cid: ch.cid, i: ch.i, owner: ch.owner, ctl: ch.ctl } : null });
          }
          if (app.foodByID) for (const [id, f] of app.foodByID) { if (!food.has(id)) food.set(id, cellXY(f)); }
        }
        return { cells, food, mine };
      }
      const myBiggest = (cells, mine) => { let m = 0; for (const [id, who] of mine) if (who === 0) { const c = cells.get(id); if (c) m = Math.max(m, c.mass); } return m; };
      const myCenter = (cells, mine) => { let x = 0, y = 0, w = 0; for (const [id, who] of mine) if (who === 0) { const c = cells.get(id); if (c) { x += c.x * c.mass; y += c.y * c.mass; w += c.mass; } } return w ? { x: x / w, y: y / w } : null; };
      function drawMap() {
        if (!mv.open) return;
        mv.raf = requestAnimationFrame(drawMap);
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const W = innerWidth, H = innerHeight;
        if (mapCv.width !== Math.round(W * dpr) || mapCv.height !== Math.round(H * dpr)) { mapCv.width = Math.round(W * dpr); mapCv.height = Math.round(H * dpr); }
        const g = mctx;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
        const { cells, food, mine, liveIds, now: tNow } = collect();
        const B = PD.primary.net.border;
        const sx = (x) => (x - mv.x) * mv.s + W / 2, sy = (y) => (y - mv.y) * mv.s + H / 2;
        // граница и сектора A1–E5
        if (B && B.width > 0) {
          const L = sx(B.left), T = sy(B.top), R = sx(B.right), Bt = sy(B.bottom);
          g.strokeStyle = '#2a2a2a'; g.lineWidth = 1;
          g.font = `700 ${Math.max(10, Math.min(90, (B.width / 5) * mv.s * 0.28))}px system-ui,sans-serif`;
          g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#1d1d1d';
          for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
            const x0 = L + (R - L) * j / 5, y0 = T + (Bt - T) * i / 5;
            g.strokeRect(x0, y0, (R - L) / 5, (Bt - T) / 5);
            g.fillText('ABCDE'[i] + (j + 1), x0 + (R - L) / 10, y0 + (Bt - T) / 10);
          }
          g.strokeStyle = '#3a3a3a'; g.lineWidth = 2; g.strokeRect(L, T, R - L, Bt - T);
        }
        // еда — точками
        g.fillStyle = '#3a3f47';
        const fr = Math.max(1, 10 * mv.s);
        for (const f of food.values()) { const x = sx(f.x), y = sy(f.y); if (x < -5 || y < -5 || x > W + 5 || y > H + 5) continue; g.fillRect(x - fr / 2, y - fr / 2, fr, fr); }
        // клетки: свои — твой цвет, компаньоны — их цвет, клан — синие, чужие: крупнее тебя — красные, мельче — бирюзовые
        const me = myBiggest(cells, mine);
        const list = [...cells.values()].sort((a, b) => a.r - b.r);
        for (const c of list) {
          const x = sx(c.x), y = sy(c.y), r = Math.max(1.5, c.r * mv.s);
          if (x + r < 0 || y + r < 0 || x - r > W || y - r > H) continue;
          let fill, stroke = null;
          const who = mine.get(c.id);
          if (c.virus) fill = '#2f9e2f';
          else if (who === 0) { fill = '#e6ebf2'; stroke = '#fff'; }
          else if (who) { fill = COLORS[who - 1]; stroke = '#fff'; }
          else if (c.clanH) { fill = '#8e5cff'; stroke = ctl.remote && ctl.remote.cid === c.clanH.cid && ctl.remote.i === c.clanH.i ? '#ffd23f' : '#d6c6ff'; }
          else if (isFriend(null, { nick: norm(c.nick) })) fill = '#3b6fd6';
          else if (me && c.mass > me * 1.25) fill = '#c0392b';
          else if (me && c.mass * 1.25 < me) fill = '#1f8f87';
          else fill = '#b08a1c';
          const stale = !liveIds.has(c.id);
          const age = stale ? Math.min(1, (tNow - c.seen) / 12000) : 0;
          g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.globalAlpha = (c.virus ? 0.7 : 0.85) * (stale ? 0.55 - age * 0.35 : 1); g.fill(); g.globalAlpha = 1;
          if (stroke) { g.lineWidth = 2; g.strokeStyle = stroke; g.stroke(); }
          if (!c.virus && r > 12) {
            g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
            const fs = Math.min(28, Math.max(9, r * 0.38));
            g.font = `600 ${fs}px system-ui,sans-serif`;
            const label = who === 0 ? 'ТЫ' : who ? 'П' + who : c.clanH ? `П${c.clanH.i}·${c.clanH.owner}` : c.nick;
            if (label) g.fillText(label.slice(0, 16), x, y - (r > 22 ? fs * 0.45 : 0));
            if (r > 22) { g.font = `${Math.max(8, fs * 0.8)}px system-ui,sans-serif`; g.fillStyle = '#ddd'; g.fillText(c.mass >= 1000 ? (c.mass / 1000).toFixed(1) + 'к' : String(c.mass), x, y + fs * 0.6); }
          }
        }
        // подписи компаньонов (даже совсем мелких — кольцом)
        const seen = new Set();
        for (const [id, who] of mine) {
          if (seen.has(who)) continue;
          const c = cells.get(id); if (!c) continue;
          seen.add(who);
          const x = sx(c.x), y = sy(c.y);
          g.beginPath(); g.arc(x, y, Math.max(9, c.r * mv.s + 5), 0, Math.PI * 2);
          g.strokeStyle = who === 0 ? '#ffffff' : COLORS[who - 1]; g.lineWidth = 2; g.stroke();
        }
        // управление со спектов: маршруты, выбранные, курсор
        if (ctl.on) {
          for (let i = 1; i <= 4; i++) {
            const h = helpers.get(HELPER_BASE_ID + i);
            if (!h || !h.session) continue;
            let cx = null;
            for (const [id, who] of mine) if (who === i) { const c = cells.get(id); if (c) { cx = c; break; } }
            const sel = ctl.sel.has(i) || ctl.held.has(i);
            if (h.route && h.route.length && cx) {
              g.strokeStyle = COLORS[i - 1]; g.lineWidth = sel ? 2.5 : 1.5; g.setLineDash([8, 6]);
              g.beginPath(); g.moveTo(sx(cx.x), sy(cx.y));
              for (const pt of h.route) g.lineTo(sx(pt.x), sy(pt.y));
              g.stroke(); g.setLineDash([]);
              for (const pt of h.route) { const x = sx(pt.x), y = sy(pt.y); g.beginPath(); g.moveTo(x - 7, y); g.lineTo(x + 7, y); g.moveTo(x, y - 7); g.lineTo(x, y + 7); g.stroke(); }
            }
            if (cx && sel) { g.beginPath(); g.arc(sx(cx.x), sy(cx.y), Math.max(14, cx.r * mv.s + 10), 0, Math.PI * 2); g.strokeStyle = COLORS[i - 1]; g.lineWidth = 4; g.stroke(); }
          }
          g.font = '800 15px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = '#ffb02e';
          const selTxt = ctl.remote ? `управляешь: ${ctl.remote.owner} · П${ctl.remote.i}${ctl.remote.granted ? '' : ' (ждём разрешения…)'}` : ctl.sel.size ? 'выбран ' + [...ctl.sel].sort().map((i) => 'П' + i).join(', ') : 'выбери: 1–4 или клик по компаньону (фиолетовые — компаньоны клана)';
          g.fillText(`🎮 УПРАВЛЕНИЕ СО СПЕКТОВ · ${selTxt}`, W / 2, 12);
          g.font = '600 12px system-ui,sans-serif'; g.fillStyle = 'rgba(255,176,46,.8)';
          g.fillText('клик по компаньону — взять · клик по карте — плыть туда · Пробел — делится · W — стреляет · ПКМ — стоп/отпустить', W / 2, 32);
          g.fillText('свои: 1–4 (держи цифру — едет за мышью) · чужой компаньон — один за раз, до его смерти · CapsLock — выход', W / 2, 48);
        }
        // подсказка
        g.font = '600 12.5px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'bottom';
        g.fillStyle = 'rgba(230,235,242,.75)';
        const n = sessionsForMap().length, ns = [...scouts.values()].filter((x) => x.session && x.session.net.isOpen && x.session.net.isOpen()).length;
        g.fillText(`ОБЗОР · окон: ${n}${ns ? ` (наблюдателей ${ns})` : ''} · клеток: ${cells.size} · бледные — видели недавно · тяни мышью · колесо — зум · двойной клик — к себе · Tab — закрыть`, W / 2, H - 10);
        if (mv.follow) { const c = myCenter(cells, mine); if (c) { mv.x += (c.x - mv.x) * 0.15; mv.y += (c.y - mv.y) * 0.15; } }
      }
      function openMap(v) {
        if (mv.open && !v) window.__pdcMapClosedAt = Date.now();
        mv.open = v;
        mapCv.style.display = v ? 'block' : 'none';
        cancelAnimationFrame(mv.raf);
        if (v) {
          const { cells, mine } = collect();
          const c = myCenter(cells, mine);
          const B = PD.primary.net.border;
          if (c) { mv.x = c.x; mv.y = c.y; } else if (B && B.width > 0) { mv.x = B.left + B.width / 2; mv.y = B.top + B.height / 2; }
          // по умолчанию — видно примерно треть карты вокруг тебя
          const span = B && B.width > 0 ? B.width / 2.5 : 7000;
          mv.s = Math.min(innerWidth, innerHeight) / span;
          mv.follow = !!c;
          drawMap();
        }
        const b = $c('[data-mapbtn]'); if (b) b.classList.toggle('on', v);
      }
      // ================= УПРАВЛЕНИЕ СО СПЕКТОВ (на карте Tab) =================
      const ctl = { on: false, sel: new Set(), held: new Set(), mouse: { x: innerWidth / 2, y: innerHeight / 2 }, remote: null, ejN: 0, ejT: 0 };
      const rcSend = (k, extra = {}) => {
        const r = ctl.remote; if (!r || !r.granted) return false;
        const w = mapWorld(ctl.mouse.x, ctl.mouse.y);
        publish({ t: 'rc', to: r.cid, i: r.i, by: clan.cid, k, x: Math.round(w.x), y: Math.round(w.y), ts: Date.now(), ...extra });
        return true;
      };
      const releaseRemote = () => { const r = ctl.remote; if (r) publish({ t: 'rel', to: r.cid, i: r.i, by: clan.cid, ts: Date.now() }); ctl.remote = null; };
      function takeRemote(ch) {
        if (ctl.remote && ctl.remote.cid === ch.cid && ctl.remote.i === ch.i) return;
        if (!ch.ctl) { toast(`${ch.owner} запретил управлять своими компаньонами`); return; }
        releaseRemote();
        ctl.remote = { cid: ch.cid, i: ch.i, owner: ch.owner, granted: false, at: Date.now() };
        ctl.sel.clear();
        publish({ t: 'take', to: ch.cid, i: ch.i, by: clan.cid, byNick: myNick(), ts: Date.now() });
        toast(`Прошу управление: ${ch.owner} · П${ch.i}…`);
      }
      const inGame = () => PD.primary.app.ownedCells.length > 0;
      const mapWorld = (cx, cy) => ({ x: (cx - innerWidth / 2) / mv.s + mv.x, y: (cy - innerHeight / 2) / mv.s + mv.y });
      const liveHelper = (i) => { const h = helpers.get(HELPER_BASE_ID + i); return h && h.session && h.session.net.isOpen() && h.status === 'alive' ? h : null; };
      const targetsNow = () => (ctl.held.size ? [...ctl.held] : [...ctl.sel]);
      function setCtl(v) {
        if (v) {
          if (!curServer()) { toast('Сначала зайди на сервер в режиме «Наблюдать»'); return; }
          if (inGame()) { toast('Управление со спектов — только в режиме «Наблюдать». Сейчас ты в игре'); return; }
          if (!cfg.enabled) toast('Компаньоны не запущены — сначала «▶ Запустить компаньонов»');
        } else {
          helpers.forEach((h) => { h.route = null; }); // компаньоны возвращаются к своему режиму
          ctl.sel.clear(); ctl.held.clear();
          releaseRemote();
        }
        ctl.on = !!v;
        const b = $c('[data-ctl]'); if (b) b.classList.toggle('on', ctl.on);
        if (v) { openMap(true); mv.follow = false; toast('Управление со спектов: 1–4 выбрать, клик — куда плыть'); }
        else toast('Управление со спектов выключено');
      }
      // зашёл в игру — управление со спектов выключается само
      setInterval(() => { if (ctl.on && inGame()) { setCtl(false); openMap(false); } }, 500);
      function act(kind) {
        const w = mapWorld(ctl.mouse.x, ctl.mouse.y);
        const who = targetsNow();
        let n = 0;
        // компаньон клана под твоим управлением: пробел — сразу, W — пачками раз в 0,3 с (бережём лимит канала)
        if (ctl.remote && ctl.remote.granted && !who.length) {
          if (kind === 'split') rcSend('split');
          else { ctl.ejN++; if (!ctl.ejT) ctl.ejT = setTimeout(() => { rcSend('ej', { n: ctl.ejN }); ctl.ejN = 0; ctl.ejT = 0; }, 300); }
          return;
        }
        for (const i of who) {
          const h = liveHelper(i); if (!h) continue;
          h.session.net.sendMouseMove(Math.floor(w.x), Math.floor(w.y));
          if (kind === 'split') h.session.net.sendSplit(); else h.session.net.sendEject();
          h.manualUntil = performance.now() + 450; // мозг не перебивает направление сразу после нажатия
          n++;
        }
        if (!n && kind === 'split') toast(who.length ? 'Этот компаньон не в игре' : ctl.remote ? 'Ждём разрешения хозяина…' : 'Выбери компаньона: 1–4 или клик по нему на карте');
      }
      function setPoint(add) {
        const w = mapWorld(ctl.mouse.x, ctl.mouse.y);
        const who = targetsNow();
        if (!who.length && ctl.remote) { if (!rcSend('go')) toast('Ждём разрешения хозяина…'); return; }
        if (!who.length) { toast('Сначала выбери компаньона: 1–4 или клик по нему'); return; }
        for (const i of who) { const h = helpers.get(HELPER_BASE_ID + i); if (!h) continue; if (add && h.route && h.route.length) h.route.push(w); else h.route = [w]; }
      }
      function ctlKey(e) {
        if (!ctl.on || !mv.open) return false;
        const d = /^Digit([1-4])$/.exec(e.code);
        if (d) {
          const i = Number(d[1]);
          if (e.type === 'keydown') {
            if (!e.repeat) { if (!e.shiftKey) ctl.sel.clear(); ctl.sel.add(i); ctl.held.add(i); }
          } else ctl.held.delete(i);
          return true;
        }
        if (e.code === 'Space') { if (e.type === 'keydown' && !e.repeat) act('split'); return true; }
        if (e.code === 'KeyW') { if (e.type === 'keydown') act('eject'); return true; } // держишь W — стреляет без остановки
        return false;
      }
      mapCv.addEventListener('mousemove', (e) => {
        ctl.mouse = { x: e.clientX, y: e.clientY };
        // держишь цифру — компаньон едет за мышью
        if (ctl.on && ctl.held.size && !mv.drag) { const w = mapWorld(e.clientX, e.clientY); for (const i of ctl.held) { const h = helpers.get(HELPER_BASE_ID + i); if (h) h.route = [w]; } }
      });
      mapCv.addEventListener('mousedown', (e) => {
        if (ctl.on && e.button === 2) {
          if (ctl.remote && !targetsNow().length) { releaseRemote(); toast('Отпустил компаньона клана'); }
          for (const i of targetsNow()) { const h = helpers.get(HELPER_BASE_ID + i); if (h) h.route = null; }
          e.preventDefault(); return;
        }
        mv.downAt = { x: e.clientX, y: e.clientY };
      });
      mapCv.addEventListener('mouseup', (e) => {
        if (!ctl.on || e.button !== 0 || !mv.downAt) return;
        const moved = Math.hypot(e.clientX - mv.downAt.x, e.clientY - mv.downAt.y);
        if (moved < 6) {
          ctl.mouse = { x: e.clientX, y: e.clientY };
          // клик по компаньону (своему или клана) — выбрать его; иначе — точка, куда плыть
          const wpt = mapWorld(e.clientX, e.clientY);
          const live = collect();
          let hit = null, hd = Infinity;
          for (const c of live.cells.values()) {
            const who = live.mine.get(c.id);
            if (!(who > 0) && !c.clanH) continue;
            const d = Math.hypot(c.x - wpt.x, c.y - wpt.y) - c.r;
            if (d < 14 / mv.s && d < hd) { hd = d; hit = { c, who }; }
          }
          if (hit && hit.who > 0) { releaseRemote(); if (!e.shiftKey) ctl.sel.clear(); ctl.sel.add(hit.who); toast(`Выбран П${hit.who}`); }
          else if (hit && hit.c.clanH) takeRemote(hit.c.clanH);
          else setPoint(e.shiftKey);
        }
      });
      mapCv.addEventListener('mousedown', (e) => { if (e.button !== 0) return; mv.drag = { x: e.clientX, y: e.clientY, cx: mv.x, cy: mv.y }; mv.follow = false; mapCv.style.cursor = 'grabbing'; e.preventDefault(); });
      window.addEventListener('mousemove', (e) => { if (!mv.drag) return; mv.x = mv.drag.cx - (e.clientX - mv.drag.x) / mv.s; mv.y = mv.drag.cy - (e.clientY - mv.drag.y) / mv.s; });
      window.addEventListener('mouseup', () => { if (mv.drag) { mv.drag = null; mapCv.style.cursor = 'grab'; } });
      mapCv.addEventListener('wheel', (e) => {
        e.preventDefault();
        const W = innerWidth, H = innerHeight;
        const wx = (e.clientX - W / 2) / mv.s + mv.x, wy = (e.clientY - H / 2) / mv.s + mv.y; // зум к курсору
        mv.s = Math.max(0.01, Math.min(2, mv.s * Math.pow(1.0015, -e.deltaY)));
        mv.x = wx - (e.clientX - W / 2) / mv.s; mv.y = wy - (e.clientY - H / 2) / mv.s;
      }, { passive: false });
      mapCv.addEventListener('dblclick', () => { mv.follow = true; });
      mapCv.addEventListener('contextmenu', (e) => e.preventDefault());
      const winKey = (e) => { // программа: цифры 1–5 — мгновенно на окно 1–5 (нет такого — откроется)
        if (!window.__pdcWin || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
        const w = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
        if (!w) return false;
        if (e.type === 'keydown' && !e.repeat && Number(w[1]) !== window.__pdcWinNo) window.__pdcWin(Number(w[1]));
        return true;
      };
      window.__pdcKey = (e) => {
        if (typing()) return false;
        if (locked()) return winKey(e); // на экране пароля переключаться между окнами тоже можно
        if (ctl.on && mv.open && /^Digit[1-4]$/.test(e.code)) return ctlKey(e); // в управлении цифры выбирают компаньонов
        if (e.code === 'F9') { // чистый экран: прячет компаньонов, чат, лидерборд и всё меню — остаётся только игра
          if (e.type === 'keydown' && !e.repeat) { const on = !document.documentElement.classList.contains('pdc-zen'); document.documentElement.classList.toggle('pdc-zen', on); if (on) { try { if (mv.open) openMap(false); } catch {} } toast(on ? 'Чистый экран · F9 — вернуть всё' : 'Интерфейс снова виден'); }
          return true;
        }
        if (e.code === 'CapsLock') { if (e.type === 'keydown' && !e.repeat) setCtl(!ctl.on); return true; }
        if (ctlKey(e)) return true;
        if (winKey(e)) return true;
        if (document.documentElement.classList.contains('pdc-zen') && e.code === 'Tab') return false; // в чистом экране карта не открывается
        if (e.code === 'Tab' || (mv.open && e.code === 'Escape')) { if (e.type === 'keydown' && !e.repeat) openMap(e.code === 'Tab' ? !mv.open : false); return true; }
        return false;
      };

      $c('[data-mapbtn]').onclick = (e) => { e.currentTarget.blur(); openMap(!mv.open); };
      $c('[data-ctl]').onclick = (e) => { e.currentTarget.blur(); setCtl(!ctl.on); };
      // ---------- колоть части: вкл/выкл + 1–2 диапазона массы ----------
      const kk = (m) => (m % 1000 ? (m / 1000).toFixed(1) : String(m / 1000)) + 'к';
      const popLabel = () => {
        if (!cfg.explode) return '💥 Колоть части: <b style="color:#ff7a7a">выкл</b>';
        const r = [`${kk(cfg.explodeMinMass)}–${kk(cfg.explodeMaxMass)}`];
        if (cfg.explode2) r.push(`${kk(cfg.explode2Min)}–${kk(cfg.explode2Max)}`);
        const lv = Math.max(1, Math.min(4, Number(cfg.huntLevel) || 1));
        return `💥 Колют <b style="color:#ffb02e">${lv === 1 ? '1 бот' : lv + ' бота'}</b>: <b style="color:#3ddc84">${r.join(' и ')}</b> <span class="muted">✎</span>`;
      };
      const syncPop = () => {
        $c('[data-pop]').innerHTML = popLabel();
        const fl = cfg.feedList || [];
        const rl0 = recvs();
        const expL = cfg.cmode === 'exp' ? `<br>🍕 EXP: кормушки до <b style="color:#3ddc84">${kk(cfg.expTarget || 5400)}</b>, потом авто-W сверху` : '';
        const farmL = cfg.cmode === 'farm' ? `<br>🌾 Фарм до <b style="color:#3ddc84">${kk(cfg.farmTo || 6000)}</b> → <b style="color:#3ddc84">${cfg.farmGive === 'recv' ? (rl0.length ? 'приниматорам' : 'тебе') : 'всем на карте'}</b> <span class="muted">${cfg.pieceMax === 64 ? '· 64х' : Number(cfg.farmSplitN) > 0 ? '· пробелы' : ''}</span>` : '';
        $c('[data-all]').innerHTML = (rl0.length
          ? `🎯 Кормят: <b style="color:#ffb02e">${rl0.map(esc2).join(', ')}</b> <span class="muted">✎</span>`
          : cfg.feedAll
          ? `🤝 Отдают: <b style="color:#ffb02e">всем от ${kk(cfg.feedAllMin)}</b> (ближайшему) <span class="muted">✎</span>`
          : `🤝 Отдают: <b style="color:#3ddc84">тебе</b> <span class="muted">✎</span>`) + farmL + expL;
        const sfb = $c('[data-sfset]');
        sfb.style.display = cfg.cmode === 'selffeed' ? 'block' : 'none';
        sfb.innerHTML = `♻ Селфид: фарм до <b style="color:#3ddc84">${kk(cfg.sfBuild)}</b> → отдают до <b style="color:#3ddc84">${kk(cfg.sfKeep)}</b> <span class="muted">✎</span>`;
      };
      syncPop();
      $c('[data-sfset]').onclick = (e) => {
        e.currentTarget.blur();
        const m = document.createElement('div');
        m.className = 'modal';
        m.innerHTML = `<div class="win"><h3>♻ Селфид</h3>
          <div class="muted">Компаньон фармит себя (крутится рядом, W себе под нос и пробелы без остановки — части подъедают) до «фарм до», потом массово пробелит и жмёт W в тебя, пока у него не останется «оставлять себе» — и снова фармит.</div>
          <div class="lbl">Фармить себя до</div><input type="text" inputmode="numeric" data-n="sfBuild">
          <div class="lbl">Оставлять себе (не убиваться в тебя)</div><input type="text" inputmode="numeric" data-n="sfKeep">
          <div class="row2"><div><div class="lbl">W раз в, мс</div><input type="text" inputmode="numeric" data-n="sfEjectMs"></div><div><div class="lbl">Пробел раз в, мс</div><input type="text" inputmode="numeric" data-n="sfSplitMs"></div></div>
          <div class="lbl">Стоит от края твоей части</div><input type="text" inputmode="numeric" data-n="sfGap">
          <label class="tg" style="margin-top:10px"><input type="checkbox" data-p="sfOwnerW"> Авто-W мне (главное окно само жмёт W в сторону курсора)</label>
          <label class="tg"><input type="checkbox" data-p64> Сервер 64х (до 64 частей)</label>
          <div class="row2" style="margin-top:12px"><button class="big" data-x style="padding:7px 0">Готово</button></div></div>`;
        wrap.appendChild(m);
        const LIM = { sfBuild: [1000, 2000000], sfKeep: [200, 1000000], sfEjectMs: [30, 2000], sfSplitMs: [60, 3000], sfGap: [50, 3000] };
        const num = (k, v) => { const n = Math.round(Number(String(v).replace(/\s+/g, ''))); return Number.isFinite(n) ? Math.max(LIM[k][0], Math.min(LIM[k][1], n)) : cfg[k]; };
        const fill = () => { m.querySelectorAll('[data-n]').forEach((el) => { el.value = cfg[el.dataset.n]; }); m.querySelectorAll('[data-p]').forEach((el) => { el.checked = !!cfg[el.dataset.p]; }); m.querySelector('[data-p64]').checked = cfg.pieceMax === 64; };
        const save = () => {
          cfg.pieceMax = m.querySelector('[data-p64]').checked ? 64 : 16;
          m.querySelectorAll('[data-n]').forEach((el) => { cfg[el.dataset.n] = num(el.dataset.n, el.value); });
          m.querySelectorAll('[data-p]').forEach((el) => { cfg[el.dataset.p] = el.checked; });
          if (cfg.sfBuild < cfg.sfKeep * 2) cfg.sfBuild = cfg.sfKeep * 2;
          saveCfg(); syncPop(); fill();
        };
        fill();
        m.querySelectorAll('input').forEach((el) => el.addEventListener('change', save));
        const close = () => { save(); m.remove(); };
        m.querySelector('[data-x]').onclick = close;
        m.addEventListener('click', (e) => { if (e.target === m) close(); });
      };
      // ---------- окно «Кого кормим»: приниматоры клана, кому отдают без них, фарм ----------
      let feedWin = null;
      function openFeedWin() {
        if (feedWin) feedWin.remove();
        const m = feedWin = document.createElement('div');
        m.className = 'modal';
        m.innerHTML = `<div class="win" style="width:min(500px,95vw);max-height:92vh;overflow:auto"><h3>🎯 Кого кормим</h3>
          <div class="lbl">Приниматоры клана — их кормят и колют компаньоны <b>всех</b> в клане (делятся между ними):</div>
          <div class="chips" data-chips></div>
          <div class="lbl">Клан:</div><div class="chips" data-cclan></div>
          <div class="lbl">Игроки на сервере (кого видно):</div><div class="chips" data-csrv></div>
          <div class="row2" style="margin-top:6px"><input type="text" data-addn placeholder="или ник вручную" maxlength="30"><button class="sm" data-addb style="flex:none">+ Добавить</button><button class="sm" data-clr style="flex:none">Снять всех</button></div>
          <div class="lbl" style="margin-top:12px;border-top:1px solid #1c2027;padding-top:10px">Когда приниматоров нет, мои компаньоны отдают:</div>
          <label class="tg"><input type="radio" name="pdc-all" value="0"> Тебе</label>
          <label class="tg"><input type="radio" name="pdc-all" value="1"> Всем подряд — ближайшему, у кого в сумме не меньше <input type="text" inputmode="numeric" data-min style="width:90px;display:inline-block"></label>
          <div class="lbl" style="margin-top:12px;border-top:1px solid #1c2027;padding-top:10px">🌾 Фарм <span class="muted">(кнопка «Фарм» в режимах)</span>: плавают по карте, собирают еду, потом отдают</div>
          <div class="row2"><div><div class="lbl">Собирать до</div><input type="text" inputmode="numeric" data-fn="farmTo"></div><div><div class="lbl">Себе оставлять (500–1000)</div><input type="text" inputmode="numeric" data-fn="farmKeep"></div></div>
          <div class="muted" style="font-size:11.5px">Отдают только пробелами (без W) — себе остаётся примерно «себе оставлять», дальше снова фармят.</div>
          <div class="lbl">Пробелы во время фарма (раз в 25–30 с, слияние ~30 с):</div>
          <label class="tg"><input type="radio" name="pdc-fs" value="0"> Без пробелов</label>
          <label class="tg"><input type="radio" name="pdc-fs" value="5"> По 5 пробелов (обычный сервер, до 16 частей)</label>
          <label class="tg"><input type="radio" name="pdc-fs" value="64"> 64х — по 6 пробелов (сервер на 64 части)</label>
          <div class="lbl">Кому отдают собранное:</div>
          <label class="tg"><input type="radio" name="pdc-fg" value="all"> Всем игрокам на карте — ближайшему (кто крупнее, чтобы съел пробел)</label>
          <label class="tg"><input type="radio" name="pdc-fg" value="recv"> Только приниматорам (нет приниматоров — тебе)</label>
          <div class="lbl" style="margin-top:12px;border-top:1px solid #1c2027;padding-top:10px">🍕 EXP <span class="muted">(Hardcore EXP, кнопка «EXP» в режимах)</span></div>
          <div class="row2"><div><div class="lbl">Растить кормушку до</div><input type="text" inputmode="numeric" data-fn="expTarget"></div><div><div class="lbl">Авто-W раз в, мс</div><input type="text" inputmode="numeric" data-fn="expWMs"></div></div>
          <div class="row2" style="margin-top:12px"><button class="big" data-x style="padding:7px 0">Готово</button></div></div>`;
        wrap.appendChild(m);
        const q = (sel) => m.querySelector(sel);
        const chip = (n, on, attr) => `<button class="chip ${on ? 'on' : ''}" ${attr}="${esc2(n)}">${on ? '🎯 ' : '+ '}${esc2(n)}</button>`;
        const fillLists = () => {
          const rl = recvs();
          q('[data-chips]').innerHTML = rl.length ? rl.map((n) => `<button class="chip on" data-rm="${esc2(n)}" title="убрать">🎯 ${esc2(n)} ✕</button>`).join('') : '<span class="muted">нет — каждый кормит себя</span>';
          const clanN = [myNick(), ...[...clan.who.values()].map((w) => w.nick)].filter((n, i, a) => n && a.findIndex((x) => norm(x) === norm(n)) === i);
          q('[data-cclan]').innerHTML = clanN.map((n) => chip(n, isRecv(n), 'data-tg')).join('') || '<span class="muted">никого</span>';
          // кого видно на сервере: ник → масса (из твоего окна и окон компаньонов), без компаньонов клана
          const seen = new Map();
          const app0 = PD.primary.app;
          const skip = new Set([...helpers.values()].map((h) => h.session && h.session.net.pid).filter(Boolean));
          for (const c of app0.cells || []) {
            if (!c || c.destroyed || c.cellType !== 'playerCell' || skip.has(pidOf(c)) || clanPids().has(pidOf(c))) continue;
            const n = nickOf(app0, c); if (!n) continue;
            let mm = 0; try { mm = app0._getCellMass(c); } catch {}
            seen.set(n, (seen.get(n) || 0) + (mm || 0));
          }
          for (const [n, cells] of world.byNick) { if (!n || [...seen.keys()].some((x) => norm(x) === n)) continue; if (cells.some((c) => clanPids().has(c.pid))) continue; seen.set(n, cells.reduce((a, c) => a + c.mass, 0)); }
          const top = [...seen.entries()].filter(([n]) => !clanN.some((x) => norm(x) === norm(n))).sort((a, b) => b[1] - a[1]).slice(0, 18);
          q('[data-csrv]').innerHTML = top.length ? top.map(([n, mm]) => chip(n, isRecv(n), 'data-tg').replace('</button>', ` <span class="muted">${kk(Math.round(mm / 100) * 100)}</span></button>`)).join('') : '<span class="muted">никого не видно</span>';
          m.querySelectorAll('[data-tg]').forEach((b) => b.onclick = () => { toggleRecv(b.dataset.tg); setTimeout(fillLists, 30); });
          m.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { setClanFeed(recvs().filter((x) => norm(x) !== norm(b.dataset.rm))); setTimeout(fillLists, 30); });
        };
        fillLists();
        q('[data-addb]').onclick = () => { const n = q('[data-addn]').value.trim(); if (n) { q('[data-addn]').value = ''; if (!isRecv(n)) setClanFeed([...recvs(), n]); setTimeout(fillLists, 30); } };
        q('[data-clr]').onclick = () => { setClanFeed([]); setTimeout(fillLists, 30); };
        m.querySelector(`input[name="pdc-all"][value="${cfg.feedAll ? 1 : 0}"]`).checked = true;
        m.querySelector(`input[name="pdc-fg"][value="${cfg.farmGive === 'recv' ? 'recv' : 'all'}"]`).checked = true;
        m.querySelector(`input[name="pdc-fs"][value="${cfg.pieceMax === 64 ? '64' : Number(cfg.farmSplitN) > 0 ? '5' : '0'}"]`).checked = true;
        const mi = q('[data-min]'); mi.value = cfg.feedAllMin;
        m.querySelectorAll('[data-fn]').forEach((el) => { el.value = cfg[el.dataset.fn]; });
        const LIM = { farmTo: [1000, 500000], farmKeep: [300, 5000], expTarget: [500, 50000], expWMs: [40, 1000] };
        const save = () => {
          cfg.feedAll = m.querySelector('input[name="pdc-all"]:checked').value === '1';
          cfg.feedList = [];
          const n = Math.round(Number(String(mi.value).replace(/\s+/g, '')));
          if (Number.isFinite(n) && n >= 0) cfg.feedAllMin = Math.min(10000000, n);
          mi.value = cfg.feedAllMin;
          cfg.farmGive = m.querySelector('input[name="pdc-fg"]:checked').value;
          const fs = m.querySelector('input[name="pdc-fs"]:checked').value;
          cfg.pieceMax = fs === '64' ? 64 : 16; cfg.farmSplitN = fs === '0' ? 0 : fs === '64' ? 6 : 5;
          m.querySelectorAll('[data-fn]').forEach((el) => { const k = el.dataset.fn; const v = Math.round(Number(String(el.value).replace(/\s+/g, ''))); if (Number.isFinite(v)) cfg[k] = Math.max(LIM[k][0], Math.min(LIM[k][1], v)); el.value = cfg[k]; });
          if (cfg.farmTo < cfg.farmKeep * 2) { cfg.farmTo = cfg.farmKeep * 2; q('[data-fn="farmTo"]').value = cfg.farmTo; }
          helpers.forEach((h) => { h.allTarget = null; h.feedPartId = null; });
          saveCfg(); syncPop();
        };
        m.querySelectorAll('input[type=radio],[data-min],[data-fn]').forEach((el) => el.addEventListener('change', save));
        m.querySelectorAll('input[type=text]').forEach((el) => el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && el.matches('[data-addn]')) q('[data-addb]').click(); }));
        const t = setInterval(() => { if (!m.isConnected) return clearInterval(t); if (!m.contains(document.activeElement) || !document.activeElement.matches('input[type=text]')) fillLists(); }, 2500);
        const close = () => { save(); m.remove(); feedWin = null; };
        q('[data-x]').onclick = close;
        m.addEventListener('click', (e) => { if (e.target === m) close(); });
      }
      $c('[data-all]').onclick = (e) => { e.currentTarget.blur(); openFeedWin(); };
      $c('[data-pop]').onclick = (e) => {
        e.currentTarget.blur();
        const m = document.createElement('div');
        m.className = 'modal';
        m.innerHTML = `<div class="win"><h3>💥 Колоть твои части вирусом</h3>
          <label class="tg"><input type="checkbox" data-p="explode"> Компаньоны колют части</label>
          <div class="lbl">Сколько колют одновременно (остальные вливают):</div>
          <div class="spd" data-lv style="margin-top:2px"><button data-l="1">1 бот<br><span class="muted">просто</span></button><button data-l="2">2 бота</button><button data-l="3">3 бота</button><button data-l="4">4 бота</button></div>
          <div class="muted" style="margin-top:4px">Колют по-разному: кто одним шаром, кто распробеливается веером у вируса и бьёт W из всех кусков; по дороге — пробел-другой вперёд. Каждый — своим вирусом.</div>
          <div class="lbl">Диапазон массы части:</div>
          <div class="row2"><input type="text" inputmode="numeric" data-n="explodeMinMass"><span style="flex:none;align-self:center">—</span><input type="text" inputmode="numeric" data-n="explodeMaxMass"></div>
          <div class="row2"><button class="sm" data-pre="20000,22500">20 000–22 500</button><button class="sm" data-pre="22500,32500">22 500–32 500</button><button class="sm" data-pre="30000,32500">30 000–32 500</button></div>
          <label class="tg" style="margin-top:10px"><input type="checkbox" data-p="explode2"> Второй диапазон (колоть и такие части тоже)</label>
          <div class="row2"><input type="text" inputmode="numeric" data-n="explode2Min"><span style="flex:none;align-self:center">—</span><input type="text" inputmode="numeric" data-n="explode2Max"></div>
          <div class="muted" style="margin-top:8px">Например: первый 20 000–22 500 и второй 30 000–32 500 — будут колоть и те, и другие.</div>
          <div class="row2" style="margin-top:12px"><button class="big" data-x style="padding:7px 0">Готово</button></div></div>`;
        wrap.appendChild(m);
        const num = (v, d) => { const n = Math.round(Number(String(v).replace(/\s+/g, ''))); return Number.isFinite(n) && n > 0 ? n : d; };
        const fill = () => { m.querySelectorAll('[data-n]').forEach((el) => { el.value = cfg[el.dataset.n]; }); m.querySelectorAll('[data-p]').forEach((el) => { el.checked = !!cfg[el.dataset.p]; }); };
        const save = () => {
          m.querySelectorAll('[data-n]').forEach((el) => { cfg[el.dataset.n] = num(el.value, cfg[el.dataset.n]); });
          m.querySelectorAll('[data-p]').forEach((el) => { cfg[el.dataset.p] = el.checked; });
          if (cfg.explodeMinMass > cfg.explodeMaxMass) [cfg.explodeMinMass, cfg.explodeMaxMass] = [cfg.explodeMaxMass, cfg.explodeMinMass];
          if (cfg.explode2Min > cfg.explode2Max) [cfg.explode2Min, cfg.explode2Max] = [cfg.explode2Max, cfg.explode2Min];
          saveCfg(); syncPop(); fill();
        };
        const syncLv = () => m.querySelectorAll('[data-l]').forEach((b) => b.classList.toggle('on', Number(b.dataset.l) === (Number(cfg.huntLevel) || 1)));
        m.querySelector('[data-lv]').addEventListener('click', (ev) => { const b = ev.target.closest('[data-l]'); if (!b) return; cfg.huntLevel = Number(b.dataset.l); cfg.explode = true; saveCfg(); syncLv(); fill(); syncPop(); });
        syncLv();
        fill();
        m.querySelectorAll('[data-n]').forEach((el) => el.addEventListener('change', save));
        m.querySelectorAll('[data-p]').forEach((el) => el.addEventListener('change', save));
        m.querySelectorAll('[data-pre]').forEach((b) => b.onclick = () => { const [a, z] = b.dataset.pre.split(',').map(Number); cfg.explodeMinMass = a; cfg.explodeMaxMass = z; cfg.explode = true; saveCfg(); fill(); syncPop(); });
        const close = () => { save(); m.remove(); };
        m.querySelector('[data-x]').onclick = close;
        m.addEventListener('click', (e) => { if (e.target === m) close(); });
      };
      syncFold();
      renderTeam();
      renderClan();
      setInterval(renderTeam, 400);
      (async () => {
        await loadKeys();
        if (cfg.cl_ccfg) await applyCfg(cfg.cl_ccfg, 0); // последняя известная настройка клана (работает и без связи)
        if (!isAdmin() && cfg.cl_ukey && curCfg()) { try { const raw = b64u.dec(cfg.cl_ukey); if (await chkOf(raw) === curCfg().chk) await setKey(raw); } catch {} }
        syncLock();
        connectRelay();
        pollCfg();
      })();
      addEventListener('pagehide', () => { if (clan.ok) publish({ t: 'bye', cid: clan.cid, ts: Date.now() }); }); // закрыл клиент — пропадает из списка сразу
      // ---------- подсветка твоих частей: полные (не вливают) и те, что будут колоть ----------
      const hl = document.createElement('canvas');
      hl.id = 'pdc-hl';
      Object.assign(hl.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', zIndex: '9997', pointerEvents: 'none' });
      document.body.appendChild(hl);
      const hctx = hl.getContext('2d');
      let hlDirty = false;
      function drawHl() {
        requestAnimationFrame(drawHl);
        const app = PD.primary.app;
        const on = cfg.cl_hl !== false && !mv.open && (!PD.activeSession || PD.activeSession === PD.primary) && app.ownedCells.length > 0;
        const W = innerWidth, H = innerHeight;
        if (!on) { if (hlDirty) { hctx.clearRect(0, 0, hl.width, hl.height); hlDirty = false; } return; }
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (hl.width !== Math.round(W * dpr) || hl.height !== Math.round(H * dpr)) { hl.width = Math.round(W * dpr); hl.height = Math.round(H * dpr); }
        hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        hctx.clearRect(0, 0, W, H);
        hlDirty = true;
        for (const id of app.ownedCells) {
          const c = app.cellsByID && app.cellsByID.get ? app.cellsByID.get(id) : null;
          if (!c) continue;
          let mass = 0; try { mass = app._getCellMass(c); } catch {} if (!(mass > 0)) mass = Math.round(c.r * c.r / 100);
          const full = isCapped({ mass });
          const pop = !full && explodeOn() && inPopRange(mass);
          if (!full && !pop) continue;
          const a = toScreen(c.x, c.y), b = toScreen(c.x + c.r, c.y);
          const r = Math.abs(b.x - a.x);
          if (r < 4 || a.x + r < 0 || a.y + r < 0 || a.x - r > W || a.y - r > H) continue;
          hctx.beginPath(); hctx.arc(a.x, a.y, r + 3, 0, Math.PI * 2);
          hctx.lineWidth = full ? 3.5 : 2.5;
          hctx.strokeStyle = full ? 'rgba(255,70,70,.95)' : 'rgba(255,176,46,.9)';
          hctx.setLineDash(full ? [] : [10, 7]); hctx.stroke(); hctx.setLineDash([]);
          if (r > 26) {
            hctx.font = `800 ${Math.min(18, Math.max(10, r * 0.16))}px system-ui,sans-serif`;
            hctx.textAlign = 'center'; hctx.textBaseline = 'bottom';
            hctx.fillStyle = full ? 'rgba(255,90,90,.95)' : 'rgba(255,176,46,.95)';
            hctx.fillText(full ? 'ЛИМИТ' : 'КОЛЮТ', a.x, a.y - r - 6);
          }
        }
      }
      requestAnimationFrame(drawHl);

      // ---------- автообновление (программа сама скачала новую версию) ----------
      // ---------- проверка обновлений (Tampermonkey и программа) ----------
      // EXE сам скачивает новую версию (при запуске и раз в 20 мин); Tampermonkey — по строке @updateURL.
      // Здесь — подсказка игроку, что вышла новая версия и как её включить. GitHub недоступен — зеркало jsDelivr.
      const UPD_URLS = ["https://raw.githubusercontent.com/airizionair-svg/petridish-client/main/client.user.js", "https://cdn.jsdelivr.net/gh/airizionair-svg/petridish-client@main/client.user.js"];
      const isExe = /Electron/i.test(navigator.userAgent);
      const verNewer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; } return false; };
      async function remoteVersion() {
        for (const u of UPD_URLS) {
          try { const r = await fetch(u + (u.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' }); if (!r.ok) continue; const m = /@version\s+([0-9.]+)/.exec((await r.text()).slice(0, 3000)); if (m) return m[1]; } catch {}
        }
        return null;
      }
      function showUpdate(v) {
        if (document.getElementById('pdc-upd')) return;
        const d = document.createElement('div');
        d.id = 'pdc-upd';
        Object.assign(d.style, { position: 'fixed', left: '50%', bottom: '14px', transform: 'translateX(-50%)', zIndex: 10004, background: '#0f1a14', border: '1px solid #2f7a4f', color: '#e6ebf2', padding: '8px 14px', borderRadius: '10px', font: '600 13px system-ui,sans-serif', cursor: 'pointer', maxWidth: '92vw', textAlign: 'center' });
        d.textContent = isExe ? `Вышла новая версия клиента ${v} — закрой программу и открой заново (обновится сама)` : `Вышла новая версия клиента ${v} — нажми сюда и потом «Обновить» в Tampermonkey`;
        d.onclick = () => { if (isExe) d.remove(); else window.open(UPD_URLS[0], '_blank'); };
        document.body.appendChild(d);
      }
      if (UPD_URLS.length) {
        const chk = async () => { const v = await remoteVersion(); if (v && verNewer(v, VERSION)) showUpdate(v); };
        setTimeout(chk, 20000); setInterval(chk, 30 * 60 * 1000);
      }
      // номер окна программы: метка в углу и крупная цифра на миг при переключении
      if (window.__pdcWinNo) {
        const badge = document.createElement('div');
        badge.id = 'pdc-winno';
        Object.assign(badge.style, { position: 'fixed', left: '8px', bottom: '6px', zIndex: 10003, font: '700 12px system-ui,sans-serif', color: '#8b95a3', background: 'rgba(10,12,16,.7)', border: '1px solid #2a2e36', borderRadius: '6px', padding: '2px 7px', pointerEvents: 'none' });
        badge.textContent = `окно ${window.__pdcWinNo} · 1–5 переключить`;
        wrap.appendChild(badge);
        const flash = document.createElement('div');
        Object.assign(flash.style, { position: 'fixed', left: '50%', top: '42%', transform: 'translate(-50%,-50%)', zIndex: 10060, font: '800 120px system-ui,sans-serif', color: 'rgba(61,220,132,.85)', textShadow: '0 0 30px #000', pointerEvents: 'none', display: 'none' });
        flash.textContent = String(window.__pdcWinNo);
        document.body.appendChild(flash);
        let ft = 0;
        addEventListener('focus', () => { flash.style.display = 'block'; clearTimeout(ft); ft = setTimeout(() => { flash.style.display = 'none'; }, 450); });
      }
      window.__pdcUpdateReady = (v) => {
        if (document.getElementById('pdc-upd')) return;
        const d = document.createElement('div');
        d.id = 'pdc-upd';
        Object.assign(d.style, { position: 'fixed', left: '50%', bottom: '14px', transform: 'translateX(-50%)', zIndex: 10004, background: '#0f1a14', border: '1px solid #2f7a4f', color: '#e6ebf2', padding: '8px 14px', borderRadius: '10px', font: '600 13px system-ui,sans-serif', cursor: 'pointer' });
        d.textContent = `Скачана новая версия клиента ${v} — нажми F5 (или сюда), чтобы включить`;
        d.onclick = () => location.reload();
        document.body.appendChild(d);
      };

      // ---------- чат от компаньонов: /p1 … /p4 ----------
      window.__pdcChat = (i, text) => {
        if (!text) { toast(`Напиши текст: /p${i} привет`); return false; }
        if (text.startsWith('/')) { toast('Через компаньонов — только сообщения, без команд'); return false; }
        const h = helpers.get(HELPER_BASE_ID + i);
        if (!h || !h.session || !(h.session.net.isOpen && h.session.net.isOpen())) { toast(`П${i} не на сервере — сообщение не отправлено`); return false; }
        try { h.session.net.sendChat(text.slice(0, 200)); } catch { toast(`П${i}: не получилось отправить`); return false; }
        toast(`П${i} (${helperIdentity(h).nickName || 'компаньон'}): ${text.slice(0, 40)}`);
        return true;
      };
      window.PDC = { clan, adminHelpers, callAll, baitAll, openMoveWin, loadServers, goServer, setClanFeed, toggleRecv, setMode, togglePause, ctl, loadKeys, isLeader, isAdmin, locked, submitPass, tryAdminKey, setPassword, banPlayer, unbanPlayer, openAdmin, openFeedWin, did: () => DID };
      console.log('[client] PetriDish Client ' + VERSION + ' готов');
    })();

    window.PDMB = {
      helpers, cfg: () => cfg, cycle,
      // общий влив (EXP): on — на ms миллисекунд (по умолчанию 90 с), off — сразу назад бродить
      pourAll(on, ms, by) { pour.until = on ? performance.now() + (Number(ms) || 90000) : 0; pour.by = String(by || ''); helpers.forEach((h) => { h.fstate = 'start'; h.plan = null; h.fr = null; }); return pourOn(); },
      pourState: () => ({ on: pourOn(), left: Math.max(0, Math.round((pour.until - performance.now()) / 1000)), by: pour.by }),
      dbg: () => { const n = performance.now(); return { focus: { ...focus, freeIn: Math.round(focus.freeAt - n) }, hs: [...helpers.values()].map((h) => ({ i: h.index, st: h.status, wh: Math.round(n - (h.wantHands || 0)), steer: h.hm ? Math.round(n - (h.hm.steerAt || 0)) : null, keys: h.hm && h.hm.keys, ready: h.hm ? Math.round(h.hm.readyAt - n) : null, ejAge: h.hm ? Math.round(n - (h.hm.ejWantAt || 0)) : null, nextEj: h.hm ? Math.round((h.hm.nextEjAt || 0) - n) : null, ejHeld: h.hm && h.hm.ejHeld, mode: h.mode })) }; },
    };
    console.log('[pdmb] Мультибокс+ ' + VERSION + ' загружен');
  }
})();
