// GitHub Actionsの envsubst によりビルド時に環境変数が注入されます
const LIFF_ID = "$LIFF_ID";
const GAS_URL = "$GAS_URL";

const GRADES = [
  "新中学１年生",
  "新中学２年生",
  "新中学３年生",
  "新高校１年生",
  "新高校２年生",
  "新高校３年生"
];

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
let CAMPUSES = [];

// true: SP版もPC版と同じ1ページ完結 / false: SP版はページ送り方式（PC版は常に1ページ完結）
const SP_SINGLE_PAGE = true;
const SINGLE_PAGE_QUERY = "(min-width: 768px)";

function isSinglePage() {
  if (SP_SINGLE_PAGE) return true;
  return Boolean(window.matchMedia) && window.matchMedia(SINGLE_PAGE_QUERY).matches;
}

const INPUT_STEPS = [1, 2, 3, 4, 5, 6];
const LAST_INPUT_STEP = 6;
const CONFIRM_STEP = 7;
const FIELD_ERRORS = {
  1: "※ まだ選択されていません。",
  2: "※ まだ選択されていません。",
  3: "※ 1つ以上選択してください。",
  4: "※ まだ入力されていません。",
  5: "※ まだ入力されていません。",
  6: "※ 10桁または11桁で入力してください。"
};

const PHASE_STEPS = [[1], [2], [3], [4, 5, 6], [7]];
let currentPhase = 0;

let returnToConfirm = false;
let editSteps = [];
let coursesForCampus = "";
let loadingDotsTimer = null;

function showSending() {
  const overlay = document.getElementById("loading-overlay");
  const dots = document.getElementById("loading-dots");
  if (!overlay || !dots) return;
  let count = 1;
  dots.textContent = ".";
  overlay.hidden = false;
  clearInterval(loadingDotsTimer);
  loadingDotsTimer = setInterval(() => {
    count = count % 3 + 1;
    dots.textContent = ".".repeat(count);
  }, 500);
}

function hideSending() {
  clearInterval(loadingDotsTimer);
  loadingDotsTimer = null;
  const overlay = document.getElementById("loading-overlay");
  if (overlay) overlay.hidden = true;
}

function updateStatus(msg) {
  const statusEl = document.getElementById("status");
  if (!statusEl) return;
  statusEl.className = "";
  statusEl.innerText = msg;
}

function showError(msg) {
  const statusEl = document.getElementById("status");
  if (!statusEl) return;
  statusEl.className = "error-msg";
  statusEl.innerText = msg;
  statusEl.style.display = "block";
  statusEl.scrollIntoView({ block: "nearest" });
}

function selectedRadio(name) {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : "";
}

function jstTodayUtc() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const value = type => Number(parts.find(part => part.type === type).value);
  return Date.UTC(value("year"), value("month") - 1, value("day"));
}

function daysUntilCourse(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return (Date.UTC(year, month - 1, day) - jstTodayUtc()) / 86400000;
}

function isCourseOpen(dateStr, closeDaysBefore) {
  return daysUntilCourse(dateStr) > closeDaysBefore;
}

function formatCourse(course) {
  const [year, month, day] = course.date.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  const isSaturday = weekday === "土";
  const isSunday = weekday === "日";
  const weekdayLabel = isSaturday || isSunday ? weekday : (course.holiday ? `${weekday}祝` : weekday);
  const dateText = `${month}月${day}日`;
  const timeText = `${course.start}-${course.end}`;
  const datetime = `${dateText}（${weekdayLabel}）${timeText}`;
  const [startHour, startMinute] = course.start.split(":").map(Number);
  const [endHour, endMinute] = course.end.split(":").map(Number);
  const durationMinutes = (endHour * 60 + endMinute) - (startHour * 60 + startMinute);
  return {
    title: course.title,
    dateText,
    weekdayLabel,
    weekdayClass: isSaturday ? "is-saturday" : (isSunday || course.holiday ? "is-sunday-or-holiday" : ""),
    timeText,
    datetime,
    durationMinutes,
    label: `${course.title} ${datetime}`,
    date: course.date,
    special: Boolean(course.special),
    specialTypes: course.specialTypes || [],
    events: course.events || []
  };
}

function removeClosedCourses(campusName) {
  const campus = findCampus(campusName);
  if (!campus) return [];
  const closed = campus.courses.filter(course => !isCourseOpen(course.date, 2));
  if (closed.length === 0) return [];
  campus.courses = campus.courses.filter(course => isCourseOpen(course.date, 2));
  return closed;
}

const LINE_URLS = {
  "京大本校": "https://page.line.me/942ydzjx?oat_content=url&openQrModal=true",
  "梅田校": "https://line.me/R/ti/p/@759lvtlr?openQrModal=true",
  "飯田橋校": "https://line.me/R/ti/p/@028tlecq?oat_content=url&ts=07221501&openQrModal=true",
  "首里校": "https://line.me/R/ti/p/@153tdlvg?ts=07221502&oat_content=url&openQrModal=true"
};

const MAP_URLS = {
  "京大本校": "https://www.google.com/maps?cid=5184591243861182797&g_mp=CiVnb29nbGUubWFwcy5wbGFjZXMudjEuUGxhY2VzLkdldFBsYWNlEAMYASAF",
  "梅田校": "https://www.google.com/maps?cid=9756492925739096344&g_mp=CiVnb29nbGUubWFwcy5wbGFjZXMudjEuUGxhY2VzLkdldFBsYWNlEAMYASAF",
  "飯田橋校": "https://www.google.com/maps?ll=35.698746,139.74434&z=15&t=m&hl=ja&gl=JP&mapclient=embed&cid=12377484610677427337"
};

const VISIBLE_MONTHS = [2];
const SINGLE_CHOICE_MINUTES = 60;
// 同時開催の特別企画（schedule.json の events[].type ごと）
// label: 見出しの名前 / lead: 見出しの下の説明 / chip: 講座名の下のタグ（省略時は schedule.json のイベント名）
const SPECIAL_EVENTS = {
  tour: {
    label: "大学見学",
    lead: "講座とあわせて、大学キャンパスを見学できる特別企画です。"
  },
  special: {
    label: "保護者向け 特別セミナー",
    lead: "お子さまが別室でプログラミング体験をしている間、保護者様は教育セミナーへご参加いただけます（最後に合流・成果発表）。",
    chip: "保護者向け 特別セミナー"
  }
};

function isVisibleItem(item) {
  const month = Number(String(item.date || "").split("/")[0]);
  return !item.hidden && VISIBLE_MONTHS.includes(month);
}

function scheduleDate(year, value) {
  const parts = String(value || "").split("/");
  if (parts.length !== 2) return "";
  const month = Number(parts[0]);
  const day = Number(parts[1]);
  if (!month || !day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// 残席（定員のある日程だけ）。メールフォームと同じ数を、LINE用Apps Script経由で受け取る。
async function fetchSeats() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(`${GAS_URL}?seats=1&t=${Date.now()}`, { cache: "no-store", signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return {};
    const body = await response.json();
    return body && body.seats ? body.seats : {};
  } catch (error) {
    return {};
  }
}

function seatKey(campus, title, datetime) {
  return [campus, title, datetime].map(value => String(value == null ? "" : value).trim()).join("|");
}

function applySeats(seats) {
  CAMPUSES.forEach(campus => {
    campus.courses.forEach(course => {
      const seat = seats[seatKey(campus.name, course.title, course.datetime)];
      course.status = seat ? seat.status : "open";
      course.remaining = seat ? seat.remaining : null;
    });
  });
}

async function refreshSeats() {
  applySeats(await fetchSeats());
}

async function loadCampuses() {
  const seatsRequest = fetchSeats();
  const response = await fetch(`https://keigo-fujiwara.github.io/new_year_2027_demo/src/new_year_2027/data/schedule.json?t=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("講座情報を読み込めませんでした。");
  }
  const schedule = await response.json();
  const year = Number(schedule.year);
  const holidays = new Set(Array.isArray(schedule.holidays) ? schedule.holidays : []);
  const items = Array.isArray(schedule.items) ? schedule.items : [];
  const removedCampuses = new Set(["横浜校"]);
  CAMPUSES = (schedule.campuses || []).filter(campus => !campus.hidden && !removedCampuses.has(campus.name)).map(campus => {
    const address = Array.isArray(campus.address) ? campus.address.filter(Boolean).join(" ") : "";
    const access = Array.isArray(campus.access) ? campus.access.filter(Boolean).join(" ") : "";
    const courses = items.filter(item => item.campus === campus.key && isVisibleItem(item)).map(item => {
      const time = String(item.time || "").split("-");
      const date = scheduleDate(year, item.date);
      const title = (item.events || []).map(event => event.name).filter(Boolean).join("・");
      const specialTypes = (item.events || []).map(event => event.type).filter(type => type in SPECIAL_EVENTS);
      return {
        title,
        date,
        start: time[0] || "",
        end: time[1] || "",
        holiday: holidays.has(item.date),
        special: specialTypes.length > 0,
        specialTypes,
        events: (item.events || []).filter(event => event.name).map(event => ({ name: event.name, type: event.type || "" }))
      };
    }).filter(course => course.title && course.date && course.start && course.end)
      .sort(compareCourses)
      .filter(course => isCourseOpen(course.date, 2))
      .map(formatCourse);
    return {
      name: campus.name,
      lineUrl: LINE_URLS[campus.name] || "",
      postalCode: campus.zip || "",
      address,
      access,
      mapUrl: MAP_URLS[campus.name] || (address
        ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(`${campus.zip || ""} ${address}`.trim())
        : ""),
      courses
    };
  }).filter(campus => campus.name && campus.courses.length > 0);
  applySeats(await seatsRequest);
}

function compareCourses(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if ((a.start || "") !== (b.start || "")) return (a.start || "") < (b.start || "") ? -1 : 1;
  return (a.title || "").localeCompare(b.title || "", "ja");
}

function findCampus(name) {
  return CAMPUSES.find(campus => campus.name === name) || null;
}

function renderCampusPreview() {
  const campus = findCampus(selectedRadio("campus"));
  const preview = document.getElementById("campus-preview");
  const toggle = document.getElementById("campus-preview-toggle");
  if (!preview || !toggle) return;
  toggle.hidden = !campus;
  toggle.setAttribute("aria-expanded", "false");
  document.getElementById("campus-preview-toggle-label").textContent = "校舎住所を確認する";
  document.getElementById("campus-preview-toggle-icon").textContent = "＋";
  preview.hidden = true;
  if (!campus) return;

  document.getElementById("campus-preview-name").textContent = campus.name;
  const postal = document.getElementById("campus-preview-postal");
  postal.textContent = campus.postalCode;
  postal.hidden = !campus.postalCode;
  document.getElementById("campus-preview-address").textContent = campus.address;
  const access = document.getElementById("campus-preview-access");
  access.textContent = campus.access;
  access.hidden = !campus.access;
  const mapLink = document.getElementById("campus-map-link");
  mapLink.href = campus.mapUrl;
  mapLink.hidden = !campus.mapUrl;
}

function toggleCampusPreview() {
  const preview = document.getElementById("campus-preview");
  const toggle = document.getElementById("campus-preview-toggle");
  const willOpen = preview.hidden;
  preview.hidden = !willOpen;
  toggle.setAttribute("aria-expanded", String(willOpen));
  document.getElementById("campus-preview-toggle-label").textContent =
    willOpen ? "校舎住所を閉じる" : "校舎住所を確認する";
  document.getElementById("campus-preview-toggle-icon").textContent = willOpen ? "−" : "＋";
}

function selectedCourses() {
  const campus = findCampus(selectedRadio("campus"));
  if (!campus) return [];
  return [...document.querySelectorAll("input[name='courses']:checked")]
    .map(input => input.value)
    .filter(value => campus.courses.some(course => course.label === value));
}

function readForm() {
  return {
    grade: selectedRadio("grade"),
    campus: selectedRadio("campus"),
    courses: selectedCourses(),
    name: document.getElementById("participant").value.trim(),
    school: document.getElementById("school").value.trim(),
    phone: document.getElementById("phone").value.trim()
  };
}

function isPhoneValid(value) {
  const digits = String(value || "")
    .replace(/[０-９]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
    .replace(/\D/g, "");
  return digits.length === 10 || digits.length === 11;
}

function isStepValid(stepNumber) {
  const data = readForm();
  if (stepNumber === 1) return Boolean(data.grade);
  if (stepNumber === 2) return Boolean(data.campus);
  if (stepNumber === 3) return data.courses.length > 0;
  if (stepNumber === 4) return Boolean(data.name);
  if (stepNumber === 5) return Boolean(data.school);
  if (stepNumber === 6) return isPhoneValid(data.phone);
  return true;
}

function stepElement(stepNumber) {
  return document.querySelector(`.step[data-step='${stepNumber}']`);
}

function phaseOfStep(stepNumber) {
  return Math.max(PHASE_STEPS.findIndex(steps => steps.includes(stepNumber)), 0);
}

function updateStepper(phase) {
  if (typeof phase === "number") currentPhase = phase;
  document.querySelectorAll("#stepper li").forEach(item => {
    const index = Number(item.dataset.phase);
    const done = index < 4 && PHASE_STEPS[index].every(isStepValid);
    item.classList.toggle("is-current", index === currentPhase);
    item.classList.toggle("is-done", done && index !== currentPhase);
    if (index === currentPhase) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
}

function phaseInView() {
  const scroller = document.scrollingElement || document.documentElement;
  if (window.innerHeight + window.scrollY >= scroller.scrollHeight - 4) return 3;
  let phase = 0;
  INPUT_STEPS.forEach(stepNumber => {
    if (stepElement(stepNumber).getBoundingClientRect().top <= 160) phase = phaseOfStep(stepNumber);
  });
  return phase;
}

function jumpToPhase(phase) {
  if (!isSinglePage()) return;
  const form = document.getElementById("apply-form");
  const confirming = form.classList.contains("is-confirming");
  if (phase === 4) {
    if (!confirming) goConfirmFromSinglePage();
    return;
  }
  if (confirming || form.classList.contains("is-editing")) {
    editFromConfirm(phase === 1 ? [2, 3] : PHASE_STEPS[phase]);
    return;
  }
  stepElement(PHASE_STEPS[phase][0]).scrollIntoView({ behavior: "smooth", block: "start" });
}

function editFromConfirm(steps) {
  returnToConfirm = true;
  editSteps = steps;
  showStep(steps[0]);
}

function isEditingSinglePage() {
  return document.getElementById("apply-form").classList.contains("is-editing");
}

function setFieldError(stepNumber, on) {
  const step = stepElement(stepNumber);
  if (!step) return;
  step.classList.toggle("has-error", on);
  let error = step.querySelector(".field-error");
  if (!error) {
    if (!on) return;
    error = document.createElement("p");
    error.className = "field-error";
    step.querySelector(".question").after(error);
  }
  error.textContent = FIELD_ERRORS[stepNumber];
  error.hidden = !on;
}

function syncCoursesForCampus() {
  const campus = selectedRadio("campus");
  if (campus === coursesForCampus) return;
  clearCourseSelections();
  coursesForCampus = campus;
  renderCourses();
}

function isConsentChecked() {
  const box = document.getElementById("consent-agree");
  return Boolean(box && box.checked);
}

// 同意チェックの状態を、ボタン（確認画面へ）と見た目に反映する
function updateConsentState() {
  const checked = isConsentChecked();
  document.getElementById("consent-agree").closest(".consent-agree").classList.toggle("is-checked", checked);
  if (checked) document.getElementById("consent-error").hidden = true;
  document.getElementById("to-confirm-btn").disabled = !checked;
  refreshNav(stepElement(LAST_INPUT_STEP));
}

function goConfirmFromSinglePage() {
  const invalid = INPUT_STEPS.filter(stepNumber => !isStepValid(stepNumber));
  INPUT_STEPS.forEach(stepNumber => setFieldError(stepNumber, invalid.includes(stepNumber)));
  if (invalid.length > 0) {
    stepElement(invalid[0]).scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  if (!isConsentChecked()) {
    document.getElementById("consent-error").hidden = false;
    document.getElementById("consent-check").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  showStep(CONFIRM_STEP);
}

function refreshNav(step) {
  if (!step) return;
  const stepNumber = Number(step.dataset.step);
  if (step.classList.contains("has-error") && isStepValid(stepNumber)) setFieldError(stepNumber, false);
  updateStepper();
  const nextBtn = step.querySelector(".next-btn");
  if (!nextBtn) return;
  nextBtn.disabled = !isStepValid(stepNumber) || (stepNumber === LAST_INPUT_STEP && !isConsentChecked());
  if (returnToConfirm && stepNumber === 2) {
    nextBtn.textContent = "無料体験講座を選ぶ";
  } else if (returnToConfirm) {
    nextBtn.textContent = "確認画面に戻る";
  } else if (stepNumber === 6) {
    nextBtn.textContent = "確認画面へ";
  } else {
    nextBtn.textContent = "次へ進む";
  }
}

function createChoice(type, name, value, checked, course) {
  const label = document.createElement("label");
  label.className = "choice";
  const input = document.createElement("input");
  input.type = type;
  input.name = name;
  input.value = value;
  input.checked = Boolean(checked);
  if (input.checked) label.classList.add("is-selected");
  const text = document.createElement("span");
  let badge = null;
  if (course) {
    label.classList.add("is-date");
    label.dataset.date = course.dateText;
    badge = seatBadge(course);
    input.setAttribute("aria-label", `${course.title} ${course.dateText}（${course.weekdayLabel}）${course.timeText} ${badge.textContent}`);
    text.className = "choice-date";
    appendStyledDatetime(text, course);
    if (course.status === "full") {
      input.checked = false;
      input.disabled = true;
      label.classList.remove("is-selected");
      label.classList.add("is-full");
    }
  } else {
    text.textContent = value;
  }
  input.addEventListener("change", () => {
    if (type === "radio") {
      label.parentElement.querySelectorAll(".choice").forEach(choice => {
        choice.classList.remove("is-selected");
      });
      label.classList.add("is-selected");
    } else {
      label.classList.toggle("is-selected", input.checked);
      if (input.checked) uncheckSameTitleSiblings(label);
    }
    if (name === "campus") {
      renderCampusPreview();
      if (isSinglePage()) syncCoursesForCampus();
    }
    refreshNav(label.closest(".step"));
  });
  label.append(input, text);
  if (badge) label.appendChild(badge);
  return label;
}

function seatBadge(course) {
  const badge = document.createElement("span");
  badge.className = "seat-badge";
  if (course.status === "full") {
    badge.classList.add("is-full");
    badge.textContent = "満員御礼";
  } else if (course.status === "few") {
    badge.classList.add("is-few");
    badge.textContent = `残り${course.remaining}名`;
  } else {
    badge.classList.add("is-open");
    badge.textContent = "受付中";
  }
  return badge;
}

function uncheckSameTitleSiblings(label) {
  const block = label.closest(".course-title-block.is-single, .course-title-block.is-one-per-day");
  if (!block) return;
  const perDay = block.classList.contains("is-one-per-day");
  block.querySelectorAll(".choice").forEach(choice => {
    if (choice === label) return;
    if (perDay && choice.dataset.date !== label.dataset.date) return;
    choice.querySelector("input").checked = false;
    choice.classList.remove("is-selected");
  });
}

// 60分コースは同じ講座を1日程だけ、それ以外は同じ講座・同じ日なら1つの時間帯だけ
function singleChoiceViolations(courses) {
  const counts = new Map();
  const duplicated = [];
  courses.forEach(course => {
    const key = course.durationMinutes === SINGLE_CHOICE_MINUTES ? course.title : `${course.title} ${course.dateText}`;
    counts.set(key, (counts.get(key) || 0) + 1);
    if (counts.get(key) === 2 && !duplicated.includes(course.title)) duplicated.push(course.title);
  });
  return duplicated;
}

// 同じ講座が同じ日に複数の時間帯で開催されているか（その場合は1つの時間帯だけ選べる）
function hasSameDaySlots(courses) {
  const seen = new Set();
  return courses.some(course => {
    if (seen.has(course.dateText)) return true;
    seen.add(course.dateText);
    return false;
  });
}

function appendStyledDatetime(container, course) {
  const weekday = document.createElement("span");
  weekday.className = `course-weekday ${course.weekdayClass}`;
  weekday.textContent = course.weekdayLabel;
  container.append(`${course.dateText}（`, weekday, `）${course.timeText}`);
}

function clearCourseSelections() {
  document.querySelectorAll("input[name='courses']").forEach(input => {
    input.checked = false;
    const choice = input.closest(".choice");
    if (choice) choice.classList.remove("is-selected");
  });
}

function groupCoursesByTitle(courses) {
  const groups = new Map();
  courses.forEach(course => {
    if (!groups.has(course.title)) groups.set(course.title, []);
    groups.get(course.title).push(course);
  });
  return [...groups.entries()];
}

function groupExtra(groupCourses) {
  if (groupCourses.some(course => (course.specialTypes || []).includes("tour"))) return "大学見学参加はこちら！";
  if (groupCourses.some(course => (course.specialTypes || []).includes("special"))) return "保護者様向け特別セミナーを同時開催！";
  return "";
}

function courseGroups(courses) {
  return [...new Set(courses.map(course => course.durationMinutes))]
    .sort((a, b) => a - b)
    .map(durationMinutes => {
      const groupCourses = courses.filter(course => course.durationMinutes === durationMinutes);
      const timeClass = durationMinutes === 60 ? "is-short" : (durationMinutes === 120 ? "is-long" : "is-other");
      return {
        minutes: `${durationMinutes}分`,
        suffix: "コース",
        extra: groupExtra(groupCourses),
        durationMinutes,
        timeClass,
        matches: course => course.durationMinutes === durationMinutes
      };
    });
}

function courseEvents(course) {
  if (Array.isArray(course.events) && course.events.length > 0) return course.events;
  return String(course.title || "").split("・").map(name => ({ name, type: "" }));
}

// 特別企画の見出し：「★ 特別企画」「同時開催」／企画名／説明
function appendSpecialToggleContent(container, group) {
  const head = document.createElement("span");
  head.className = "special-head";
  const badges = document.createElement("span");
  badges.className = "special-badges";
  const badge = document.createElement("span");
  badge.className = "course-group-time is-special";
  badge.textContent = "★ 特別企画";
  const concurrent = document.createElement("span");
  concurrent.className = "special-concurrent";
  concurrent.textContent = "同時開催";
  badges.append(badge, concurrent);
  const name = document.createElement("span");
  name.className = "special-title";
  name.textContent = group.suffix;
  head.append(badges, name);
  group.specialTypes.forEach(type => {
    if (!SPECIAL_EVENTS[type].lead) return;
    const lead = document.createElement("span");
    lead.className = "special-lead";
    lead.textContent = SPECIAL_EVENTS[type].lead;
    head.appendChild(lead);
  });
  container.appendChild(head);
}

function appendSeminarRow(heading, role, name) {
  const row = document.createElement("span");
  row.className = "seminar-row";
  const label = document.createElement("span");
  label.className = "seminar-role";
  label.textContent = role;
  const colon = document.createElement("span");
  colon.className = "seminar-colon";
  colon.textContent = "：";
  const value = document.createElement("span");
  value.className = "seminar-name";
  value.textContent = name;
  row.append(label, colon, value);
  heading.appendChild(row);
}

// 特別企画の講座名：セミナーは中高生／保護者様、見学は講座名＋タグ
function setSpecialHeading(heading, course, fallbackTitle) {
  const events = courseEvents(course);
  const main = events.filter(event => !SPECIAL_EVENTS[event.type]).map(event => event.name).filter(Boolean).join("・");
  if ((course.specialTypes || []).includes("special")) {
    heading.classList.add("is-seminar");
    heading.replaceChildren();
    const lines = document.createElement("span");
    lines.className = "seminar-lines";
    appendSeminarRow(lines, "中高生", main || fallbackTitle);
    appendSeminarRow(lines, "保護者様", "特別セミナー");
    const concurrent = document.createElement("span");
    concurrent.className = "seminar-concurrent";
    concurrent.textContent = "同時開催";
    heading.append(lines, concurrent);
    return;
  }
  heading.textContent = main || fallbackTitle;
  const chips = document.createElement("span");
  chips.className = "special-chips";
  events.filter(event => SPECIAL_EVENTS[event.type]).forEach(event => {
    const chip = document.createElement("span");
    chip.className = `special-chip is-${event.type}`;
    chip.textContent = SPECIAL_EVENTS[event.type].chip || event.name;
    chips.appendChild(chip);
  });
  if (chips.childElementCount > 0) heading.appendChild(chips);
}

function renderCourses() {
  const campus = findCampus(selectedRadio("campus"));
  const keep = new Set(selectedCourses());
  const list = document.getElementById("course-list");
  list.replaceChildren();
  if (!campus || campus.courses.length === 0) {
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent = campus
      ? "この校舎で申し込みできる無料体験講座はありません。"
      : "校舎を選ぶと、申し込みできる講座が表示されます。";
    list.appendChild(note);
    refreshNav(document.querySelector(".step[data-step='3']"));
    return;
  }

  const groups = courseGroups(campus.courses);

  groups.forEach(group => {
    const courses = campus.courses.filter(group.matches);
    if (courses.length === 0) return;

    const section = document.createElement("section");
    section.className = group.timeClass === "is-special" ? "course-group is-special" : "course-group";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "course-group-toggle";
    toggle.setAttribute("aria-expanded", "false");
    const title = document.createElement("span");
    if (group.specialTypes) {
      appendSpecialToggleContent(title, group);
    } else {
      const time = document.createElement("span");
      time.className = `course-group-time ${group.timeClass}`;
      time.textContent = group.minutes;
      const main = document.createElement("span");
      main.className = "course-group-main";
      main.append(time, group.suffix);
      title.appendChild(main);
      if (group.extra) {
        title.classList.add("has-extra");
        const extra = document.createElement("span");
        extra.className = "course-group-extra";
        extra.textContent = group.extra;
        title.appendChild(extra);
      }
    }
    const icon = document.createElement("span");
    icon.className = "course-group-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "＋";
    toggle.append(title, icon);

    const options = document.createElement("div");
    options.className = "course-group-options";
    options.hidden = true;
    groupCoursesByTitle(courses).forEach(([courseTitle, sameTitleCourses]) => {
      const single = group.durationMinutes === SINGLE_CHOICE_MINUTES;
      const onePerDay = !single && hasSameDaySlots(sameTitleCourses);
      const block = document.createElement("div");
      block.className = single
        ? "course-title-block is-single"
        : (onePerDay ? "course-title-block is-one-per-day" : "course-title-block");
      const heading = document.createElement("p");
      heading.className = "course-title-name";
      if (sameTitleCourses[0].special) setSpecialHeading(heading, sameTitleCourses[0], courseTitle);
      else heading.textContent = courseTitle;
      if (single || onePerDay) {
        const badge = document.createElement("span");
        badge.className = "single-badge";
        badge.textContent = single ? "1日程のみ" : "時間帯は1つのみ";
        heading.insertBefore(badge, heading.querySelector(".special-chips"));
      }
      const dates = document.createElement("div");
      dates.className = "course-date-list";
      const keptKeys = new Set();
      sameTitleCourses.forEach(course => {
        const key = single ? "all" : course.dateText;
        const keepThis = keep.has(course.label) && !((single || onePerDay) && keptKeys.has(key));
        if (keepThis) keptKeys.add(key);
        dates.appendChild(createChoice("checkbox", "courses", course.label, keepThis, course));
      });
      block.append(heading, dates);
      options.appendChild(block);
    });

    const hasSelection = courses.some(course => keep.has(course.label));
    if (hasSelection) {
      options.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
      icon.textContent = "−";
    }

    toggle.addEventListener("click", () => {
      const willOpen = options.hidden;
      options.hidden = !willOpen;
      toggle.setAttribute("aria-expanded", String(willOpen));
      icon.textContent = willOpen ? "−" : "＋";
    });

    section.append(toggle, options);
    list.appendChild(section);
  });
  refreshNav(document.querySelector(".step[data-step='3']"));
}

function renderConfirm() {
  const data = readForm();
  const rows = [
    ["新学年", data.grade, 1],
    ["校舎", data.campus, 2],
    ["申込講座", data.courses.join("\n"), 3],
    ["参加者氏名", data.name, 4],
    ["学校名", data.school, 5],
    ["電話番号", data.phone, 6]
  ];
  const list = document.getElementById("confirm-list");
  list.replaceChildren();
  rows.forEach(([label, value, stepNumber]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "confirm-item";
    const labelEl = document.createElement("span");
    labelEl.className = "confirm-label";
    labelEl.textContent = label;
    const valueEl = document.createElement("span");
    valueEl.className = "confirm-value";
    if (stepNumber === 3) {
      appendCourseLines(valueEl, data.courses);
    } else {
      valueEl.textContent = value;
    }
    const edit = document.createElement("span");
    edit.className = "confirm-edit";
    edit.textContent = "✎ 変更する";
    button.setAttribute("aria-label", `${label}を変更する`);
    button.append(labelEl, valueEl, edit);
    button.addEventListener("click", () => {
      editFromConfirm(stepNumber === 2 ? [2, 3] : [stepNumber]);
    });
    list.appendChild(button);
  });
}

function appendCourseLines(container, labels) {
  const campus = findCampus(selectedRadio("campus"));
  labels.forEach(label => {
    const course = campus && campus.courses.find(item => item.label === label);
    const block = document.createElement("span");
    block.className = "confirm-course";
    const title = document.createElement("span");
    title.className = "confirm-course-title";
    title.textContent = course ? course.title : label;
    const datetime = document.createElement("span");
    datetime.className = "confirm-course-datetime";
    if (course && course.datetime) {
      const datetimeLabel = document.createElement("span");
      datetimeLabel.className = "confirm-course-datetime-label";
      datetimeLabel.textContent = "日時";
      datetime.append(datetimeLabel);
      appendStyledDatetime(datetime, course);
    }
    block.append(title, datetime);
    container.appendChild(block);
  });
}

function showSinglePage(stepNumber) {
  const editing = returnToConfirm && stepNumber < 7 && editSteps.includes(stepNumber);
  if (!editing) {
    returnToConfirm = false;
    editSteps = [];
  }
  document.getElementById("apply-form").classList.toggle("is-editing", editing);
  document.querySelectorAll(".step").forEach(step => {
    const number = Number(step.dataset.step);
    step.classList.toggle("is-edit-target", editing && editSteps.includes(number));
    step.classList.toggle("is-edit-last", editing && number === editSteps[editSteps.length - 1]);
  });
  if (stepNumber === 7) {
    renderConfirm();
    window.scrollTo(0, 0);
    return;
  }
  renderCourses();
  coursesForCampus = selectedRadio("campus");
  INPUT_STEPS.forEach(number => refreshNav(stepElement(number)));
  const target = stepElement(stepNumber);
  if (stepNumber <= 1 || editing) window.scrollTo(0, 0);
  else target.scrollIntoView({ block: "start" });
}

function showStep(stepNumber) {
  document.getElementById("status").style.display = "none";
  document.querySelectorAll(".step").forEach(step => {
    step.classList.toggle("is-active", step.dataset.step === String(stepNumber));
  });
  const form = document.getElementById("apply-form");
  const single = isSinglePage();
  form.classList.toggle("is-single", single);
  form.classList.toggle("is-confirming", single && stepNumber === 7);
  document.getElementById("apply-flow").classList.toggle("is-single-flow", single);
  updateStepper(phaseOfStep(stepNumber));
  if (single) {
    showSinglePage(stepNumber);
    return;
  }
  if (stepNumber === 3) renderCourses();
  if (stepNumber === 2) renderCampusPreview();
  if (stepNumber === 7) renderConfirm();
  const active = document.querySelector(".step.is-active");
  if (active) refreshNav(active);
  if (active && window.matchMedia && window.matchMedia("(pointer: fine)").matches) {
    const input = active.querySelector("input[type='text'], input[type='tel']");
    if (input) input.focus();
  }
}

function goNext(step) {
  const stepNumber = Number(step.dataset.step);
  if (!isStepValid(stepNumber)) return;
  if (stepNumber === LAST_INPUT_STEP && !isConsentChecked()) return;
  if (isSinglePage() && isEditingSinglePage()) {
    goConfirmFromSinglePage();
    return;
  }
  if (stepNumber === 2 && selectedRadio("campus") !== coursesForCampus) {
    clearCourseSelections();
  }
  if (stepNumber === 3) {
    coursesForCampus = selectedRadio("campus");
  }
  if (returnToConfirm && stepNumber === 2) {
    showStep(3);
    return;
  }
  if (returnToConfirm || stepNumber >= 6) {
    returnToConfirm = false;
    showStep(7);
    return;
  }
  showStep(stepNumber + 1);
}

function courseParts(label) {
  const campus = findCampus(selectedRadio("campus"));
  const course = campus && campus.courses.find(item => item.label === label);
  if (course) return { title: course.title, datetime: course.datetime };
  return { title: label, datetime: "" };
}

function buildMessage(data) {
  const courses = data.courses.map(label => {
    const course = courseParts(label);
    return course.datetime ? `・${course.title}\n　${course.datetime}` : `・${course.title}`;
  }).join("\n");
  return [
    "【2027年度 春の無料体験講座 申込】",
    `新学年：${data.grade}`,
    `校舎：${data.campus}`,
    "申込講座：",
    courses,
    `参加者氏名：${data.name}`,
    `学校名：${data.school}`,
    `電話番号：${data.phone}`,
    ...campusGuideLines(data.campus)
  ].join("\n");
}

function campusGuideLines(campusName) {
  const campus = findCampus(campusName);
  if (!campus || !campus.address) return [];
  return [
    "校舎のご案内：",
    campus.postalCode,
    campus.address,
    campus.access,
    campus.mapUrl
  ].filter(Boolean);
}

function flexCampusGuide(campusName) {
  const campus = findCampus(campusName);
  if (!campus || !campus.address) return [];
  const contents = [
    { type: "separator" },
    { type: "text", text: "校舎のご案内", size: "sm", color: "#06C755", weight: "bold" }
  ];
  if (campus.postalCode) {
    contents.push({
      type: "text",
      text: campus.postalCode,
      size: "sm",
      color: "#222222",
      wrap: true,
      margin: "sm"
    });
  }
  contents.push({
    type: "text",
    text: campus.address,
    size: "sm",
    color: "#222222",
    wrap: true,
    margin: "sm"
  });
  if (campus.access) {
    contents.push({
      type: "text",
      text: campus.access,
      size: "sm",
      color: "#555555",
      wrap: true,
      margin: "sm"
    });
  }
  if (campus.mapUrl) {
    contents.push({
      type: "button",
      style: "link",
      height: "sm",
      color: "#06C755",
      margin: "md",
      action: { type: "uri", label: "地図を開く", uri: campus.mapUrl }
    });
  }
  return contents;
}

function flexField(label, value) {
  return {
    type: "box",
    layout: "vertical",
    spacing: "xs",
    contents: [
      { type: "text", text: label, size: "sm", color: "#06C755", weight: "bold" },
      { type: "text", text: value || " ", size: "lg", color: "#222222", wrap: true }
    ]
  };
}

function flexCourse(label, index) {
  const course = courseParts(label);
  const contents = [
    { type: "text", text: course.title, size: "lg", color: "#222222", weight: "bold", wrap: true }
  ];
  if (course.datetime) {
    contents.push({
      type: "box",
      layout: "baseline",
      spacing: "sm",
      margin: "md",
      contents: [
        { type: "text", text: "日時", size: "sm", color: "#0f9b20", weight: "bold", flex: 0 },
        { type: "text", text: course.datetime, size: "md", color: "#222222", wrap: true, flex: 1 }
      ]
    });
  }
  return {
    type: "box",
    layout: "vertical",
    backgroundColor: "#f4fbf6",
    cornerRadius: "8px",
    paddingAll: "14px",
    margin: index === 0 ? "md" : "lg",
    contents
  };
}

function flexLogo() {
  return {
    type: "image",
    url: "https://beengineer-organization.github.io/trial-lesson/logo_color.png",
    size: "lg",
    aspectRatio: "5:2",
    aspectMode: "fit",
    align: "center"
  };
}

function buildFlexMessage(data) {
  const courseContents = data.courses.map((label, index) => flexCourse(label, index));

  return {
    type: "flex",
    altText: "2027年度 春の無料体験講座の申込を受け付けました",
    contents: {
      type: "bubble",
      size: "mega",
      header: {
        type: "box",
        layout: "vertical",
        backgroundColor: "#06C755",
        paddingAll: "18px",
        contents: [
          { type: "text", text: "申込を受け付けました", color: "#FFFFFF", weight: "bold", size: "xl", wrap: true },
          { type: "text", text: "2027年度 春の無料体験講座", color: "#E7FFEF", size: "md", margin: "sm", wrap: true }
        ]
      },
      body: {
        type: "box",
        layout: "vertical",
        spacing: "lg",
        paddingAll: "18px",
        contents: [
          flexLogo(),
          flexField("新学年", data.grade),
          flexField("校舎", data.campus),
          flexField("参加者氏名", data.name),
          flexField("学校名", data.school),
          flexField("電話番号", data.phone),
          { type: "separator" },
          { type: "text", text: "申込講座", size: "sm", color: "#06C755", weight: "bold" },
          ...courseContents,
          ...flexCampusGuide(data.campus),
          { type: "separator" },
          {
            type: "text",
            text: `${data.campus}からのご連絡をお待ちください。`,
            size: "md",
            color: "#555555",
            wrap: true
          }
        ]
      }
    }
  };
}

function showDone(campusName, lineNote) {
  const campus = findCampus(campusName);
  document.getElementById("done-thanks").textContent =
    `申込ありがとうございました。\n${campusName}からのご連絡をお待ちください。${lineNote ? `\n\n${lineNote}` : ""}`;
  document.getElementById("done-guide").textContent =
    `今後のご連絡は、\n${campusName}専用LINE\nで行うとスムーズになります。\n友だち追加をお願いいたします。`;
  const link = document.getElementById("campus-line-link");
  link.href = campus.lineUrl;
  link.textContent = `${campusName}専用LINEを友だち追加する`;
  document.getElementById("apply-flow").style.display = "none";
  document.getElementById("status").style.display = "none";
  document.getElementById("done-step").style.display = "block";
}

function resetForm() {
  refreshSeats().then(() => {
    if (isShown("apply-flow")) renderCourses();
  });
  returnToConfirm = false;
  coursesForCampus = "";
  document.getElementById("apply-form").reset();
  const submitButton = document.getElementById("submit-btn");
  submitButton.disabled = false;
  submitButton.textContent = "申込";
  document.querySelectorAll(".choice.is-selected").forEach(choice => {
    choice.classList.remove("is-selected");
  });
  INPUT_STEPS.forEach(stepNumber => setFieldError(stepNumber, false));
  renderCampusPreview();
  document.getElementById("done-step").style.display = "none";
  document.getElementById("apply-flow").style.display = "block";
  updateConsentState();
  showStep(1);
}

function liffInClient() {
  try {
    return typeof liff !== "undefined" && !!liff.isInClient && liff.isInClient();
  } catch (error) {
    return false;
  }
}

async function trySendInChat(message, text) {
  if (typeof liff === "undefined" || !liff.sendMessages) {
    return { ok: false, message: "確認メッセージは、LINEのトークから開いたときだけ送れます。" };
  }
  if (!openedFromChat()) {
    return {
      ok: false,
      message: "公式アカウントとのトーク以外から開いたため、トークへは送れませんでした。トーク画面のメニューやメッセージから開いてください。"
    };
  }
  const permissionError = await ensureChatPermission();
  if (permissionError) return { ok: false, message: permissionError };
  const payloads = [];
  if (message) payloads.push([message]);
  if (text) payloads.push([{ type: "text", text: text }]);
  let lastError = "";
  for (let index = 0; index < payloads.length; index += 1) {
    try {
      await liff.sendMessages(payloads[index]);
      return { ok: true, message: "" };
    } catch (error) {
      lastError = error && error.message ? error.message : "";
    }
  }
  if (/permission/i.test(lastError)) {
    lastError = "トークへの送信が許可されていません。「最近使用したサービス」から開き直した場合も送れません。トーク画面から開き直してください。";
  }
  return { ok: false, message: lastError };
}

async function getLineProfile() {
  try {
    const profile = await liff.getProfile();
    return {
      userId: profile.userId || "",
      displayName: profile.displayName || ""
    };
  } catch (err) {
    try {
      const context = liff.getContext ? liff.getContext() : null;
      const decoded = liff.getDecodedIDToken ? liff.getDecodedIDToken() : null;
      return {
        userId: context && context.userId ? context.userId : "",
        displayName: decoded && decoded.name ? decoded.name : ""
      };
    } catch (contextError) {
      return { userId: "", displayName: "" };
    }
  }
}

function requestGas(payload) {
  return fetch(GAS_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  })
    .then(response => {
      if (!response.ok) {
        throw new Error("スプレッドシートに保存できませんでした。");
      }
      return response.json();
    })
    .catch(() => requestGasByScript(payload));
}

function requestGasByScript(payload) {
  return new Promise((resolve, reject) => {
    const callbackName = `gasCallback_${Date.now()}`;
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("スプレッドシートに保存できませんでした。通信に時間がかかっています。もう一度お試しください。"));
    }, 45000);
    function cleanup() {
      clearTimeout(timer);
      delete window[callbackName];
      script.remove();
    }
    window[callbackName] = result => {
      cleanup();
      resolve(result || {});
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("スプレッドシートに保存できませんでした。Apps Scriptを最新のコードに更新してから、もう一度お試しください。"));
    };
    const params = new URLSearchParams({
      callback: callbackName,
      payload: JSON.stringify(payload)
    });
    script.src = `${GAS_URL}?${params.toString()}`;
    document.body.appendChild(script);
  });
}

async function submitApplication() {
  const data = readForm();
  if (!data.grade || !data.campus || data.courses.length === 0 || !data.name || !data.school || !isPhoneValid(data.phone)) {
    showStep(
      !data.grade ? 1
        : !data.campus ? 2
          : data.courses.length === 0 ? 3
            : !data.name ? 4
              : !data.school ? 5
                : 6
    );
    return;
  }

  const campus = findCampus(data.campus);
  const duplicated = campus ? singleChoiceViolations(campus.courses.filter(course => data.courses.includes(course.label))) : [];
  if (duplicated.length > 0) {
    showStep(3);
    showError(`${duplicated.map(title => `「${title}」`).join("、")}は、1つの日程・時間帯だけ選んでください。`);
    return;
  }

  const closedSelected = removeClosedCourses(data.campus).filter(course => data.courses.includes(course.label));
  if (closedSelected.length > 0) {
    const remaining = readForm().courses;
    showStep(remaining.length > 0 ? 7 : 3);
    showError(`${closedSelected.map(course => `「${course.title} ${course.datetime}」`).join("、")}は、開催2日前のため申込受付を終了しました。${remaining.length > 0 ? "内容を確認して、もう一度お申し込みください。" : "ほかの日程を選んでください。"}`);
    return;
  }

  const button = document.getElementById("submit-btn");
  button.disabled = true;
  button.textContent = "送信中...";
  showSending();

  let sentInChat = false;
  let lineDelivered = false;
  let lineNote = "";
  try {
    const messageText = buildMessage(data);
    const flexMessage = buildFlexMessage(data);
    const profile = await getLineProfile();
    const courseDetails = data.courses.map(courseParts);
    // 先に保存（残席の確認）し、受け付けられてからLINEへ確認メッセージを送る
    const result = await requestGas({
      ...data,
      courseTitles: courseDetails.map(course => course.title),
      courseDatetimes: courseDetails.map(course => course.datetime),
      submittedAt: new Date().toISOString(),
      lineName: profile.displayName,
      userId: profile.userId,
      messageText: "",
      flexMessage: null,
      deliverLine: false
    });
    if (!result || result.status !== "success") {
      const detail = result && result.message ? result.message : "";
      if (result && result.full) {
        await refreshSeats();
        showStep(3);
      }
      throw new Error(detail || "申込を保存できませんでした。");
    }
    const sent = await trySendInChat(flexMessage, messageText);
    sentInChat = sent.ok;
    const sendError = sent.message || "";
    lineDelivered = sentInChat;
    if (!sentInChat) {
      const push = await requestGas({ action: "push", userId: profile.userId, messageText, flexMessage }).catch(() => null);
      if (push && push.message) lineNote = push.message;
      lineDelivered = Boolean(push && push.lineSent);
    }
    const deliveryNote = sentInChat
      ? "確認メッセージは、この申込を開いたトークに送りました。"
      : lineDelivered
        ? "確認メッセージは、このミニアプリの公式アカウントとのトークに届きます。校舎専用LINEとは別のトークです。"
        : [lineNote, sendError, liffDiagnostics()].filter(Boolean).join("\n") || "確認メッセージをトークへ送れませんでした。";
    showDone(data.campus, deliveryNote);
  } catch (err) {
    const detail = err && err.message ? err.message : "送信できませんでした。もう一度お試しください。";
    showError(detail);
    button.disabled = false;
    button.textContent = "申込";
  } finally {
    hideSending();
  }
}

function isShown(id) {
  const element = document.getElementById(id);
  return Boolean(element) && element.style.display !== "none";
}

function handleEnterKey(event) {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const target = event.target;
  if (target && target.closest && target.closest("button, a, textarea")) return;
  if (!document.getElementById("loading-overlay").hidden) return;

  let button = null;
  if (isShown("apply-flow") && isSinglePage()) {
    if (document.getElementById("apply-form").classList.contains("is-confirming")) {
      button = document.getElementById("submit-btn");
    } else {
      const order = ["participant", "school", "phone"]
        .filter(id => document.getElementById(id).offsetParent !== null);
      const index = target ? order.indexOf(target.id) : -1;
      if (index >= 0 && index < order.length - 1) {
        event.preventDefault();
        document.getElementById(order[index + 1]).focus();
        return;
      }
      button = document.getElementById("to-confirm-btn");
    }
  } else if (isShown("apply-flow")) {
    const step = document.querySelector(".step.is-active");
    if (!step) return;
    button = step.dataset.step === "7"
      ? document.getElementById("submit-btn")
      : step.querySelector(".next-btn");
  }
  if (!button) return;
  event.preventDefault();
  if (!button.disabled) button.click();
}

function closeLine(event) {
  if (!liffInClient() || !liff.closeWindow) return;
  if (event) event.preventDefault();
  liff.closeWindow();
}

function chatContextType() {
  try {
    const context = liff.getContext ? liff.getContext() : null;
    return context && context.type ? context.type : "";
  } catch (error) {
    return "";
  }
}

function liffDiagnostics() {
  try {
    const context = liff.getContext ? liff.getContext() : null;
    const openedId = context && context.liffId ? context.liffId : "不明";
    const lines = [
      `起動元：${context && context.type ? context.type : "不明"}`,
      `LIFFブラウザ：${liffInClient() ? "はい" : "いいえ"}`,
      `開いたLIFF ID：${openedId}`,
      `設定のLIFF ID：${LIFF_ID}`
    ];
    if (openedId !== "不明" && openedId !== LIFF_ID) {
      lines.push("開いたミニアプリと設定のLIFF IDが違います。");
    }
    return lines.join("\n");
  } catch (error) {
    return "";
  }
}

function openedFromChat() {
  return ["utou", "group", "room"].includes(chatContextType());
}

async function chatPermissionState() {
  if (typeof liff === "undefined" || !liff.permission || !liff.permission.query) return "granted";
  try {
    const status = await liff.permission.query("chat_message.write");
    return status && status.state ? status.state : "granted";
  } catch (error) {
    return "granted";
  }
}

function canRequestPermissionScreen() {
  try {
    return Boolean(liff.isApiAvailable && liff.isApiAvailable("skipChannelVerificationScreen"));
  } catch (error) {
    return false;
  }
}

async function ensureChatPermission() {
  const state = await chatPermissionState();
  if (state === "granted") return "";
  if (state === "unavailable") {
    return "LINE Developersで、このミニアプリのスコープ「chat_message.write」がオフになっています。";
  }
  if (canRequestPermissionScreen()) {
    try {
      await liff.permission.requestAll();
      if (await chatPermissionState() === "granted") return "";
    } catch (error) {}
  }
  return "トークへの送信が許可されていません。LINEのトークを開き直し、許可画面で「許可する」を選んでください。";
}

async function startApplication() {
  if (typeof liff !== "undefined" && openedFromChat()) await ensureChatPermission();
  document.getElementById("status").style.display = "none";
  document.getElementById("apply-flow").style.display = "block";
  showStep(1);
}

function setupForm() {
  const gradeList = document.getElementById("grade-list");
  GRADES.forEach(grade => gradeList.appendChild(createChoice("radio", "grade", grade, false)));

  const campusList = document.getElementById("campus-list");
  CAMPUSES.forEach(campus => campusList.appendChild(createChoice("radio", "campus", campus.name, false)));

  document.querySelectorAll(".next-btn").forEach(button => {
    button.addEventListener("click", () => {
      if (button.disabled) return;
      goNext(button.closest(".step"));
    });
  });

  ["participant", "school", "phone"].forEach(id => {
    document.getElementById(id).addEventListener("input", event => {
      refreshNav(event.target.closest(".step"));
    });
  });

  document.getElementById("apply-form").addEventListener("submit", event => {
    event.preventDefault();
  });
  document.getElementById("submit-btn").addEventListener("click", submitApplication);
  document.getElementById("to-confirm-btn").addEventListener("click", goConfirmFromSinglePage);
  document.getElementById("edit-btn").addEventListener("click", () => showStep(1));
  document.querySelectorAll("#stepper li").forEach(item => {
    item.addEventListener("click", () => jumpToPhase(Number(item.dataset.phase)));
  });
  let stepperFrame = 0;
  window.addEventListener("scroll", () => {
    if (stepperFrame || !isSinglePage() || !isShown("apply-flow")) return;
    const form = document.getElementById("apply-form");
    if (form.classList.contains("is-confirming") || form.classList.contains("is-editing")) return;
    stepperFrame = requestAnimationFrame(() => {
      stepperFrame = 0;
      updateStepper(phaseInView());
    });
  }, { passive: true });
  if (window.matchMedia) {
    const query = window.matchMedia(SINGLE_PAGE_QUERY);
    const onLayoutChange = () => {
      if (!isShown("apply-flow")) return;
      const confirming = document.getElementById("apply-form").classList.contains("is-confirming");
      const active = document.querySelector(".step.is-active");
      const current = confirming ? 7 : Number(active ? active.dataset.step : 1);
      const firstInvalid = INPUT_STEPS.find(stepNumber => !isStepValid(stepNumber));
      showStep(isSinglePage() || current === 7 ? current : (firstInvalid || 7));
    };
    if (query.addEventListener) query.addEventListener("change", onLayoutChange);
    else if (query.addListener) query.addListener(onLayoutChange);
  }
  document.getElementById("consent-agree").addEventListener("change", updateConsentState);
  document.getElementById("campus-preview-toggle").addEventListener("click", toggleCampusPreview);
  document.getElementById("restart-btn").addEventListener("click", resetForm);
  document.getElementById("back-btn").addEventListener("click", closeLine);
  document.addEventListener("keydown", handleEnterKey);
  document.getElementById("campus-line-link").addEventListener("click", event => {
    const url = event.currentTarget.href;
    if (!url || !liffInClient() || !liff.openWindow) return;
    event.preventDefault();
    liff.openWindow({ url: url, external: true });
  });
}

window.addEventListener("DOMContentLoaded", () => {
  updateStatus("講座情報を読み込み中...");
  loadCampuses()
    .then(() => {
      if (CAMPUSES.length === 0) {
        showError("現在申し込みできる無料体験講座はありません。");
        return;
      }
      setupForm();
      startLiff();
    })
    .catch(err => {
      showError(err && err.message ? err.message : "講座情報を読み込めませんでした。");
    });
});

function startLiff() {
  updateStatus("LINE SDK初期化中...");

  if (typeof liff === "undefined") {
    showError("エラー: LINE SDKの読み込みに失敗しました。");
    return;
  }

  liff.init({ liffId: LIFF_ID })
    .then(() => {
      if (!liff.isLoggedIn()) {
        liff.login();
        return;
      }
      startApplication();
    })
    .catch(err => {
      showError(`初期化エラー: ${err.message || err}`);
    });
}


