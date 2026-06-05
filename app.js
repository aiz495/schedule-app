const DISCOVERY_DOC = "https://www.googleapis.com/discovery/v1/apis/calendar/v3/rest";
const SCOPES = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly";
const STORAGE_KEY = "schedule-manager-settings";
const LOCAL_EVENTS_KEY = "schedule-manager-local-events";
const SLOT_MINUTES = 5;
const SLOT_COUNT = 288;
const SLOT_HEIGHT = 10;
const TIMELINE_PAD = 18;
const WEEKDAYS = ["日曜日", "月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日"];

let gapiReady = false;
let gisReady = false;
let tokenClient = null;
let accessToken = null;
let calendarId = null;
let selectedDate = startOfDay(new Date());
let events = [];
let selection = null;
let notificationTimer = null;

const els = {};

window.gapiLoaded = () => {
  gapi.load("client", async () => {
    gapiReady = true;
    await initializeGoogleClient();
    updateAuthState();
  });
};

window.gisLoaded = () => {
  gisReady = true;
  initializeTokenClient();
  updateAuthState();
};

document.addEventListener("DOMContentLoaded", () => {
  bindElements();
  loadSettings();
  bindEvents();
  selectedDate = startOfDay(new Date());
  els.datePicker.value = formatDateInput(selectedDate);
  updateNotificationState();
  render();
  loadEvents();
  notificationTimer = window.setInterval(checkBrowserNotifications, 30000);
});

function bindElements() {
  [
    "prevDay",
    "nextDay",
    "datePicker",
    "todayButton",
    "clientIdInput",
    "apiKeyInput",
    "calendarNameInput",
    "googleSettings",
    "saveConfigButton",
    "connectButton",
    "disconnectButton",
    "enableNotificationsButton",
    "syncState",
    "notificationState",
    "eventCount",
    "busyTotal",
    "freeTotal",
    "weekdayLabel",
    "dayTitle",
    "refreshButton",
    "newEventButton",
    "timeline",
    "eventDialog",
    "eventForm",
    "dialogTitle",
    "eventId",
    "recurringEventId",
    "eventTitle",
    "startTime",
    "endTime",
    "eventMemo",
    "notifyStart",
    "notifyEnd",
    "weekdayGrid",
    "repeatUntil",
    "recurrenceScopeField",
    "formError",
    "deleteButton",
  ].forEach((id) => {
    els[id] = document.getElementById(id);
  });
}

function bindEvents() {
  els.prevDay.addEventListener("click", () => changeDate(-1));
  els.nextDay.addEventListener("click", () => changeDate(1));
  els.todayButton.addEventListener("click", () => setDate(new Date()));
  els.datePicker.addEventListener("change", () => setDate(parseDateInput(els.datePicker.value)));
  els.saveConfigButton.addEventListener("click", saveSettings);
  els.connectButton.addEventListener("click", connectGoogle);
  els.disconnectButton.addEventListener("click", disconnectGoogle);
  els.refreshButton.addEventListener("click", loadEvents);
  els.newEventButton.addEventListener("click", () => openEventDialog({ start: "09:00", end: "10:00" }));
  els.enableNotificationsButton.addEventListener("click", requestNotificationPermission);
  els.eventForm.addEventListener("submit", saveEventFromForm);
  els.deleteButton.addEventListener("click", deleteCurrentEvent);
  document.querySelectorAll(".dialog-close").forEach((button) => {
    button.addEventListener("click", () => els.eventDialog.close());
  });
  document.querySelectorAll("input[name='repeatType']").forEach((radio) => {
    radio.addEventListener("change", updateRepeatControls);
  });
}

function loadSettings() {
  const settings = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  els.clientIdInput.value = settings.clientId || "";
  els.apiKeyInput.value = settings.apiKey || "";
  els.calendarNameInput.value = settings.calendarName || "Schedule Manager";
  els.googleSettings.open = !settings.clientId || !settings.apiKey;
}

function saveSettings() {
  const settings = getSettings();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  initializeGoogleClient();
  initializeTokenClient();
  updateAuthState("設定を保存しました");
}

function getSettings() {
  return {
    clientId: els.clientIdInput.value.trim(),
    apiKey: els.apiKeyInput.value.trim(),
    calendarName: els.calendarNameInput.value.trim() || "Schedule Manager",
  };
}

async function initializeGoogleClient() {
  const { apiKey } = getSettings();
  if (!gapiReady || !apiKey) return;
  await gapi.client.init({ apiKey, discoveryDocs: [DISCOVERY_DOC] });
}

function initializeTokenClient() {
  const { clientId } = getSettings();
  if (!gisReady || !clientId) return;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPES,
    callback: "",
  });
}

async function connectGoogle() {
  saveSettings();
  if (!gapiReady || !gisReady || !tokenClient) {
    setStatus("Googleライブラリまたは設定が未準備です", false);
    return;
  }
  tokenClient.callback = async (response) => {
    if (response.error) {
      setStatus("認証に失敗しました", false);
      return;
    }
    accessToken = response.access_token;
    gapi.client.setToken({ access_token: accessToken });
    await ensureCalendar();
    await loadEvents();
    setStatus("接続済み", true);
  };
  tokenClient.requestAccessToken({ prompt: accessToken ? "" : "consent" });
}

function disconnectGoogle() {
  const token = window.gapi?.client?.getToken?.();
  if (token) window.google?.accounts?.oauth2?.revoke(token.access_token);
  window.gapi?.client?.setToken?.("");
  accessToken = null;
  calendarId = null;
  loadEvents();
  updateAuthState("未接続");
}

function updateAuthState(message) {
  const ready = Boolean(accessToken && calendarId);
  setStatus(message || (ready ? "接続済み" : "未接続"), ready);
}

function setStatus(text, ready) {
  els.syncState.textContent = text;
  els.syncState.classList.toggle("ready", ready);
}

async function ensureCalendar() {
  const targetName = getSettings().calendarName;
  const list = await gapi.client.calendar.calendarList.list({ minAccessRole: "owner" });
  const found = (list.result.items || []).find((cal) => cal.summary === targetName);
  if (found) {
    calendarId = found.id;
    return;
  }
  const created = await gapi.client.calendar.calendars.insert({
    resource: {
      summary: targetName,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  });
  calendarId = created.result.id;
}

async function loadEvents() {
  if (!accessToken || !calendarId) {
    events = loadLocalEvents();
    render();
    return;
  }
  setStatus("同期中", true);
  const timeMin = toIso(startOfDay(selectedDate));
  const timeMax = toIso(addDays(startOfDay(selectedDate), 1));
  const response = await gapi.client.calendar.events.list({
    calendarId,
    timeMin,
    timeMax,
    singleEvents: true,
    orderBy: "startTime",
    showDeleted: false,
  });
  events = (response.result.items || [])
    .filter((item) => item.start?.dateTime && item.end?.dateTime)
    .map(fromGoogleEvent)
    .sort((a, b) => a.start - b.start);
  render();
  setStatus("接続済み", true);
}

function loadLocalEvents() {
  const all = JSON.parse(localStorage.getItem(LOCAL_EVENTS_KEY) || "[]");
  const dayStart = startOfDay(selectedDate).getTime();
  const dayEnd = addDays(startOfDay(selectedDate), 1).getTime();
  return all
    .filter((event) => event.start >= dayStart && event.start < dayEnd)
    .map((event) => ({ ...event, start: new Date(event.start), end: new Date(event.end) }))
    .sort((a, b) => a.start - b.start);
}

function saveLocalEvents(nextEvents) {
  const all = JSON.parse(localStorage.getItem(LOCAL_EVENTS_KEY) || "[]");
  const dayStart = startOfDay(selectedDate).getTime();
  const dayEnd = addDays(startOfDay(selectedDate), 1).getTime();
  const outside = all.filter((event) => event.start < dayStart || event.start >= dayEnd);
  localStorage.setItem(
    LOCAL_EVENTS_KEY,
    JSON.stringify([...outside, ...nextEvents.map((event) => ({ ...event, start: event.start.getTime(), end: event.end.getTime() }))])
  );
}

function render() {
  renderDateHeader();
  renderTimeline();
  renderSummary();
  updateRepeatControls();
}

function renderDateHeader() {
  els.datePicker.value = formatDateInput(selectedDate);
  els.weekdayLabel.textContent = WEEKDAYS[selectedDate.getDay()];
  els.dayTitle.textContent = new Intl.DateTimeFormat("ja-JP", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(selectedDate);
}

function renderTimeline() {
  els.timeline.innerHTML = "";
  const labels = document.createElement("div");
  labels.className = "time-labels";
  for (let hour = 0; hour <= 24; hour += 1) {
    const label = document.createElement("div");
    label.className = "time-label";
    label.style.top = `${TIMELINE_PAD + hour * 12 * SLOT_HEIGHT}px`;
    label.textContent = `${String(hour).padStart(2, "0")}:00`;
    labels.append(label);
  }

  const grid = document.createElement("div");
  grid.className = "grid-area";
  grid.addEventListener("pointerdown", startSelection);
  grid.addEventListener("pointermove", moveSelection);
  grid.addEventListener("pointerup", endSelection);
  grid.addEventListener("pointercancel", cancelSelection);

  getFreeBlocks().forEach((block) => grid.append(renderFreeBlock(block)));
  events.forEach((event) => grid.append(renderEventBlock(event)));

  els.timeline.append(labels, grid);
}

function renderFreeBlock(block) {
  const node = document.createElement("div");
  node.className = "free-block";
  positionNode(node, block.start, block.end);
  node.textContent = `${formatTime(block.start)}-${formatTime(block.end)} 空き`;
  return node;
}

function renderEventBlock(event) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = `event-block${event.completed ? " completed" : ""}`;
  positionNode(node, event.start, event.end);
  node.innerHTML = `
    <div class="event-title">
      <input class="complete-toggle" type="checkbox" ${event.completed ? "checked" : ""} aria-label="完了">
      <span>${escapeHtml(displayTitle(event))}</span>
    </div>
    <div class="event-time">${formatTime(event.start)}-${formatTime(event.end)}</div>
  `;
  node.addEventListener("click", (eventClick) => {
    if (eventClick.target.classList.contains("complete-toggle")) return;
    openEventDialog(event);
  });
  node.querySelector(".complete-toggle").addEventListener("click", (eventClick) => {
    eventClick.stopPropagation();
    toggleComplete(event);
  });
  return node;
}

function positionNode(node, start, end) {
  const top = TIMELINE_PAD + minutesSinceStart(start) / SLOT_MINUTES * SLOT_HEIGHT;
  const height = Math.max(((end - start) / 60000 / SLOT_MINUTES) * SLOT_HEIGHT - 3, 24);
  node.style.top = `${top}px`;
  node.style.height = `${height}px`;
}

function renderSummary() {
  const busyMinutes = events.reduce((sum, event) => sum + (event.end - event.start) / 60000, 0);
  els.eventCount.textContent = `${events.length}件`;
  els.busyTotal.textContent = formatDuration(busyMinutes);
  els.freeTotal.textContent = formatDuration(1440 - busyMinutes);
}

function getFreeBlocks() {
  const dayStart = startOfDay(selectedDate);
  const blocks = [];
  let cursor = dayStart;
  events.forEach((event) => {
    if (event.start > cursor) blocks.push({ start: cursor, end: event.start });
    if (event.end > cursor) cursor = event.end;
  });
  const dayEnd = addDays(dayStart, 1);
  if (cursor < dayEnd) blocks.push({ start: cursor, end: dayEnd });
  return blocks.filter((block) => block.end > block.start);
}

function startSelection(pointerEvent) {
  if (pointerEvent.button !== 0) return;
  const slot = slotFromPointer(pointerEvent);
  selection = { anchor: slot, current: slot, element: document.createElement("div") };
  selection.element.className = "selection-block";
  pointerEvent.currentTarget.append(selection.element);
  pointerEvent.currentTarget.setPointerCapture(pointerEvent.pointerId);
  drawSelection();
}

function moveSelection(pointerEvent) {
  if (!selection) return;
  selection.current = slotFromPointer(pointerEvent);
  drawSelection();
}

function endSelection() {
  if (!selection) return;
  const { startSlot, endSlot } = getSelectionSlots();
  const element = selection.element;
  selection = null;
  element.remove();
  if (endSlot <= startSlot) return;
  openEventDialog({
    start: slotToTime(startSlot),
    end: slotToTime(endSlot),
  });
}

function cancelSelection() {
  if (selection?.element) selection.element.remove();
  selection = null;
}

function drawSelection() {
  const { startSlot, endSlot } = getSelectionSlots();
  const start = dateWithTime(selectedDate, slotToTime(startSlot));
  const end = slotToDisplayTime(endSlot);
  selection.element.style.top = `${TIMELINE_PAD + startSlot * SLOT_HEIGHT}px`;
  selection.element.style.height = `${Math.max((endSlot - startSlot) * SLOT_HEIGHT, SLOT_HEIGHT)}px`;
  selection.element.textContent = `${formatTime(start)}-${end}`;
}

function getSelectionSlots() {
  const a = selection.anchor;
  const b = selection.current + 1;
  return {
    startSlot: Math.max(0, Math.min(a, b)),
    endSlot: Math.min(SLOT_COUNT, Math.max(a, b)),
  };
}

function slotFromPointer(pointerEvent) {
  const rect = pointerEvent.currentTarget.getBoundingClientRect();
  const timelineHeight = SLOT_COUNT * SLOT_HEIGHT;
  const y = Math.max(0, Math.min(timelineHeight - 1, pointerEvent.clientY - rect.top - TIMELINE_PAD));
  return Math.floor(y / SLOT_HEIGHT);
}

function openEventDialog(event) {
  const isExisting = Boolean(event.id);
  els.dialogTitle.textContent = isExisting ? "予定を編集" : "予定を追加";
  els.eventId.value = event.id || "";
  els.recurringEventId.value = event.recurringEventId || "";
  els.eventTitle.value = stripCompletePrefix(event.title || "");
  els.startTime.value = typeof event.start === "string" ? event.start : formatTime(event.start);
  els.endTime.value = typeof event.end === "string" ? event.end : formatTime(event.end);
  els.eventMemo.value = event.memo || "";
  els.notifyStart.checked = Boolean(event.notifyStart);
  els.notifyEnd.checked = Boolean(event.notifyEnd);
  els.deleteButton.classList.toggle("hidden", !isExisting);
  els.recurrenceScopeField.classList.toggle("hidden", !(event.recurringEventId || event.recurrence?.length));
  els.formError.textContent = "";
  setRepeatControls(event);
  els.eventDialog.showModal();
}

function setRepeatControls(event) {
  const recurrence = event.recurrence?.[0] || "";
  const repeatType = recurrence.includes("FREQ=DAILY") ? "daily" : recurrence.includes("FREQ=WEEKLY") ? "weekly" : "none";
  document.querySelector(`input[name='repeatType'][value='${repeatType}']`).checked = true;
  els.weekdayGrid.querySelectorAll("input").forEach((input) => {
    input.checked = recurrence.includes(`BYDAY=${input.value}`) || recurrence.includes(`,${input.value}`) || recurrence.endsWith(input.value);
  });
  const until = recurrence.match(/UNTIL=(\d{8})/);
  els.repeatUntil.value = until ? `${until[1].slice(0, 4)}-${until[1].slice(4, 6)}-${until[1].slice(6, 8)}` : "";
  updateRepeatControls();
}

function updateRepeatControls() {
  const repeatType = document.querySelector("input[name='repeatType']:checked")?.value || "none";
  els.weekdayGrid.classList.toggle("hidden", repeatType !== "weekly");
  els.repeatUntil.closest("label").classList.toggle("hidden", repeatType === "none");
}

async function saveEventFromForm(submitEvent) {
  submitEvent.preventDefault();
  const payload = readFormPayload();
  const validation = validatePayload(payload);
  if (validation) {
    els.formError.textContent = validation;
    return;
  }
  if (hasOverlap(payload)) {
    els.formError.textContent = "他の予定と時間が重なるため保存できません。";
    return;
  }
  if (accessToken && calendarId) {
    await saveGoogleEvent(payload);
  } else {
    saveLocalEvent(payload);
  }
  els.eventDialog.close();
  await loadEvents();
}

function readFormPayload() {
  const id = els.eventId.value || null;
  const recurringEventId = els.recurringEventId.value || null;
  const title = els.eventTitle.value.trim();
  const completed = events.find((event) => event.id === id)?.completed || false;
  const start = dateWithTime(selectedDate, els.startTime.value);
  const end = dateWithTime(selectedDate, els.endTime.value);
  return {
    id,
    recurringEventId,
    title,
    completed,
    start,
    end,
    memo: els.eventMemo.value.trim(),
    notifyStart: els.notifyStart.checked,
    notifyEnd: els.notifyEnd.checked,
    recurrence: buildRecurrence(),
    scope: document.querySelector("input[name='recurrenceScope']:checked")?.value || "single",
  };
}

function validatePayload(payload) {
  if (!payload.title) return "予定名を入力してください。";
  if (!payload.start || !payload.end || payload.end <= payload.start) return "終了時刻は開始時刻より後にしてください。";
  if (minutesSinceStart(payload.start) % 5 !== 0 || minutesSinceStart(payload.end) % 5 !== 0) return "時刻は5分単位で入力してください。";
  if (payload.recurrence?.[0]?.includes("FREQ=WEEKLY") && !payload.recurrence[0].includes("BYDAY=")) return "毎週の場合は曜日を1つ以上選択してください。";
  return "";
}

function hasOverlap(payload) {
  return events.some((event) => {
    if (event.id === payload.id) return false;
    if (payload.scope === "all" && event.recurringEventId === payload.id) return false;
    return payload.start < event.end && payload.end > event.start;
  });
}

function buildRecurrence() {
  const repeatType = document.querySelector("input[name='repeatType']:checked")?.value || "none";
  if (repeatType === "none") return [];
  const parts = [`FREQ=${repeatType === "daily" ? "DAILY" : "WEEKLY"}`];
  if (repeatType === "weekly") {
    const days = [...els.weekdayGrid.querySelectorAll("input:checked")].map((input) => input.value);
    if (days.length) parts.push(`BYDAY=${days.join(",")}`);
  }
  if (els.repeatUntil.value) parts.push(`UNTIL=${els.repeatUntil.value.replaceAll("-", "")}T235959Z`);
  return [`RRULE:${parts.join(";")}`];
}

async function saveGoogleEvent(payload) {
  if (payload.id && payload.recurringEventId && payload.scope === "following") {
    await splitRecurringSeries(payload);
    return;
  }
  const resource = toGoogleEvent(payload);
  if (!payload.id) {
    await gapi.client.calendar.events.insert({ calendarId, resource });
  } else if (payload.recurringEventId && payload.scope === "all") {
    await gapi.client.calendar.events.patch({ calendarId, eventId: payload.recurringEventId, resource });
  } else {
    await gapi.client.calendar.events.patch({ calendarId, eventId: payload.id, resource });
  }
}

async function splitRecurringSeries(payload) {
  const master = await gapi.client.calendar.events.get({ calendarId, eventId: payload.recurringEventId });
  const previousDay = addDays(startOfDay(payload.start), -1);
  await gapi.client.calendar.events.patch({
    calendarId,
    eventId: payload.recurringEventId,
    resource: { recurrence: addUntilToRecurrence(master.result.recurrence || [], previousDay) },
  });
  await gapi.client.calendar.events.insert({ calendarId, resource: toGoogleEvent({ ...payload, id: null, recurringEventId: null }) });
}

function saveLocalEvent(payload) {
  const next = events.filter((event) => event.id !== payload.id);
  next.push({ ...payload, id: payload.id || crypto.randomUUID() });
  saveLocalEvents(next);
}

async function deleteCurrentEvent() {
  const payload = readFormPayload();
  if (!payload.id) return;
  if (accessToken && calendarId) {
    if (payload.recurringEventId && payload.scope === "following") {
      await gapi.client.calendar.events.patch({
        calendarId,
        eventId: payload.recurringEventId,
        resource: { recurrence: addUntilToRecurrence(events.find((event) => event.id === payload.id)?.recurrence || [], addDays(startOfDay(payload.start), -1)) },
      });
    } else {
      await gapi.client.calendar.events.delete({
        calendarId,
        eventId: payload.recurringEventId && payload.scope === "all" ? payload.recurringEventId : payload.id,
      });
    }
  } else {
    saveLocalEvents(events.filter((event) => event.id !== payload.id));
  }
  els.eventDialog.close();
  await loadEvents();
}

async function toggleComplete(event) {
  const completed = !event.completed;
  const title = completed ? `[完了] ${stripCompletePrefix(event.title)}` : stripCompletePrefix(event.title);
  if (accessToken && calendarId) {
    await gapi.client.calendar.events.patch({
      calendarId,
      eventId: event.id,
      resource: {
        summary: title,
        extendedProperties: { private: { completed: String(completed) } },
      },
    });
  } else {
    const next = events.map((item) => (item.id === event.id ? { ...item, title, completed } : item));
    saveLocalEvents(next);
  }
  await loadEvents();
}

function toGoogleEvent(payload) {
  return {
    summary: payload.completed ? `[完了] ${stripCompletePrefix(payload.title)}` : stripCompletePrefix(payload.title),
    description: payload.memo,
    start: { dateTime: toIso(payload.start), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    end: { dateTime: toIso(payload.end), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    recurrence: payload.recurrence,
    reminders: payload.notifyStart
      ? { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] }
      : { useDefault: false, overrides: [] },
    extendedProperties: {
      private: {
        completed: String(payload.completed),
        notifyEnd: String(payload.notifyEnd),
        app: "schedule-manager",
      },
    },
  };
}

function fromGoogleEvent(item) {
  const privateProps = item.extendedProperties?.private || {};
  return {
    id: item.id,
    recurringEventId: item.recurringEventId || "",
    title: item.summary || "(無題)",
    start: new Date(item.start.dateTime),
    end: new Date(item.end.dateTime),
    memo: item.description || "",
    notifyStart: Boolean(item.reminders?.overrides?.some((reminder) => reminder.minutes === 10)),
    notifyEnd: privateProps.notifyEnd === "true",
    completed: privateProps.completed === "true" || (item.summary || "").startsWith("[完了]"),
    recurrence: item.recurrence || [],
  };
}

function addUntilToRecurrence(recurrence, untilDate) {
  const until = `UNTIL=${formatDateInput(untilDate).replaceAll("-", "")}T235959Z`;
  const current = recurrence[0] || "RRULE:FREQ=DAILY";
  const withoutUntil = current.replace(/;?UNTIL=\d{8}T\d{6}Z/, "");
  return [`${withoutUntil};${until}`];
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) return;
  await Notification.requestPermission();
  updateNotificationState();
}

function updateNotificationState() {
  if (!("Notification" in window)) {
    els.notificationState.textContent = "非対応";
    return;
  }
  const ready = Notification.permission === "granted";
  els.notificationState.textContent = ready ? "許可済み" : "未許可";
  els.notificationState.classList.toggle("ready", ready);
}

function checkBrowserNotifications() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const now = new Date();
  events.forEach((event) => {
    if (!event.notifyEnd) return;
    const notifyAt = new Date(event.end.getTime() - 10 * 60000);
    const key = `notified-end-${event.id}-${formatDateInput(event.start)}`;
    if (Math.abs(now - notifyAt) < 30000 && !sessionStorage.getItem(key)) {
      new Notification("終了10分前", { body: `${displayTitle(event)} ${formatTime(event.end)}まで` });
      sessionStorage.setItem(key, "1");
    }
  });
}

function changeDate(delta) {
  setDate(addDays(selectedDate, delta));
}

function setDate(date) {
  selectedDate = startOfDay(date);
  loadEvents();
}

function startOfDay(date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function parseDateInput(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatDateInput(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateWithTime(date, time) {
  const [hours, minutes] = time.split(":").map(Number);
  const next = startOfDay(date);
  next.setHours(hours, minutes, 0, 0);
  return next;
}

function formatTime(date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function slotToTime(slot) {
  const total = slot * SLOT_MINUTES;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function slotToDisplayTime(slot) {
  return slot >= SLOT_COUNT ? "24:00" : slotToTime(slot);
}

function minutesSinceStart(date) {
  return date.getHours() * 60 + date.getMinutes();
}

function toIso(date) {
  return date.toISOString();
}

function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (!mins) return `${hours}時間`;
  return `${hours}時間${mins}分`;
}

function displayTitle(event) {
  return event.completed ? `[完了] ${stripCompletePrefix(event.title)}` : stripCompletePrefix(event.title);
}

function stripCompletePrefix(title) {
  return title.replace(/^\[完了\]\s*/, "");
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
}

window.addEventListener("beforeunload", () => {
  if (notificationTimer) window.clearInterval(notificationTimer);
});
