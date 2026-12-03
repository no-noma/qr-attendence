const state = {
  students: [],
  selectedStudent: null,
  token: new URLSearchParams(window.location.search).get("token") || ""
};

const els = {
  liveClock: document.getElementById("liveClock"),
  liveStatusPill: document.getElementById("liveStatusPill"),
  tabs: document.querySelectorAll(".tab-btn"),
  panels: document.querySelectorAll(".tab-panel"),
  groupFilterSelect: document.getElementById("groupFilterSelect"),
  studentSearchInput: document.getElementById("studentSearchInput"),
  studentSelect: document.getElementById("studentSelect"),
  selectedStudentCard: document.getElementById("selectedStudentCard"),
  profileName: document.getElementById("profileName"),
  profileId: document.getElementById("profileId"),
  profileGroup: document.getElementById("profileGroup"),
  markAttendanceBtn: document.getElementById("markAttendanceBtn"),
  studentFeedback: document.getElementById("studentFeedback"),
  qrImage: document.getElementById("qrImage"),
  qrLinkText: document.getElementById("qrLinkText"),
  refreshQrBtn: document.getElementById("refreshQrBtn"),
  openScanLinkBtn: document.getElementById("openScanLinkBtn"),
  journalGroupFilter: document.getElementById("journalGroupFilter"),
  refreshJournalBtn: document.getElementById("refreshJournalBtn"),
  statTotal: document.getElementById("statTotal"),
  statPresent: document.getElementById("statPresent"),
  statLate: document.getElementById("statLate"),
  statMarked: document.getElementById("statMarked"),
  journalTableBody: document.getElementById("journalTableBody")
};

function switchTab(tabId) {
  els.tabs.forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tabId));
  els.panels.forEach((panel) => panel.classList.toggle("active", panel.id === tabId));
  if (tabId === "qrTab") loadQr();
  if (tabId === "journalTab") loadJournal();
}

els.tabs.forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

async function loadStudents() {
  const group = els.groupFilterSelect.value;
  const search = els.studentSearchInput.value;
  const params = new URLSearchParams({ group, search });
  const res = await fetch(`/api/students?${params}`);
  state.students = await res.json();

  els.studentSelect.innerHTML = "";
  state.students.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = `${s.name} (${s.id} • ${s.group})`;
    els.studentSelect.appendChild(opt);
  });

  if (state.selectedStudent) {
    const stillThere = state.students.find((s) => s.id === state.selectedStudent.id);
    if (!stillThere) {
      state.selectedStudent = null;
      updateStudentProfile();
    }
  }
}

function updateStudentProfile() {
  if (!state.selectedStudent) {
    els.selectedStudentCard.classList.add("hidden");
    els.markAttendanceBtn.disabled = true;
    return;
  }

  els.selectedStudentCard.classList.remove("hidden");
  els.profileName.textContent = state.selectedStudent.name;
  els.profileId.textContent = `ID: ${state.selectedStudent.id}`;
  els.profileGroup.textContent = `Топ: ${state.selectedStudent.group}`;
  els.markAttendanceBtn.disabled = false;
}

els.studentSelect.addEventListener("change", () => {
  const id = els.studentSelect.value;
  state.selectedStudent = state.students.find((s) => s.id === id) || null;
  updateStudentProfile();
  els.studentFeedback.classList.add("hidden");
});

els.groupFilterSelect.addEventListener("change", loadStudents);
els.studentSearchInput.addEventListener("input", loadStudents);

function showFeedback(type, text) {
  els.studentFeedback.className = `feedback ${type}`;
  els.studentFeedback.textContent = text;
  els.studentFeedback.classList.remove("hidden");
}

els.markAttendanceBtn.addEventListener("click", async () => {
  if (!state.selectedStudent) return;

  els.markAttendanceBtn.disabled = true;
  try {
    const res = await fetch("/api/attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentId: state.selectedStudent.id,
        token: state.token || undefined
      })
    });
    const data = await res.json();

    if (!res.ok) {
      showFeedback("err", data.error || "Қате шықты");
      return;
    }

    const fbType = data.record.status === "LATE" ? "warn" : "ok";
    showFeedback(
      fbType,
      `${data.record.studentName} (${data.record.studentId}, ${data.record.group}) — ${data.record.statusText} (${data.record.time})`
    );
  } catch {
    showFeedback("err", "Сервермен байланыс үзілді");
  } finally {
    els.markAttendanceBtn.disabled = false;
  }
});

async function loadQr() {
  const res = await fetch("/api/qr");
  const data = await res.json();
  els.qrImage.src = data.qrDataUrl;
  els.qrLinkText.textContent = data.scanUrl;
  els.openScanLinkBtn.href = data.scanUrl;
}

els.refreshQrBtn.addEventListener("click", async () => {
  await fetch("/api/qr/rotate", { method: "POST" });
  await loadQr();
});

async function loadJournal() {
  const group = els.journalGroupFilter.value;
  const res = await fetch(`/api/attendance?group=${encodeURIComponent(group)}`);
  const data = await res.json();

  els.statTotal.textContent = data.stats.totalStudents;
  els.statPresent.textContent = data.stats.presentCount;
  els.statLate.textContent = data.stats.lateCount;
  els.statMarked.textContent = data.stats.totalMarked;

  if (!data.records.length) {
    els.journalTableBody.innerHTML = `<tr><td colspan="6" class="empty-cell">Әзірге белгілер жоқ</td></tr>`;
    return;
  }

  els.journalTableBody.innerHTML = data.records
    .map((r) => {
      const badgeClass = r.status === "LATE" ? "pill-warning" : "pill-success";
      return `
        <tr>
          <td>${r.studentId}</td>
          <td>${r.studentName}</td>
          <td>${r.group}</td>
          <td>${r.pairLabel}</td>
          <td>${r.time}</td>
          <td><span class="pill ${badgeClass}">${r.statusText}</span></td>
        </tr>
      `;
    })
    .join("");
}

els.journalGroupFilter.addEventListener("change", loadJournal);
els.refreshJournalBtn.addEventListener("click", loadJournal);

async function syncClockAndStatus() {
  try {
    const res = await fetch("/api/attendance");
    const data = await res.json();
    els.liveClock.textContent = data.serverTime;

    const st = data.classStatus;
    els.liveStatusPill.textContent = st.message;
    els.liveStatusPill.className = "pill";

    if (st.status === "ON_TIME") {
      els.liveStatusPill.classList.add("pill-success");
    } else if (st.status === "LATE" || st.status === "BREAK") {
      els.liveStatusPill.classList.add("pill-warning");
    } else {
      els.liveStatusPill.classList.add("pill-danger");
    }
  } catch {
    els.liveStatusPill.textContent = "Байланыс жоқ";
    els.liveStatusPill.className = "pill pill-danger";
  }
}

// Бастапқы іске қосу
loadStudents();
loadQr();
syncClockAndStatus();
setInterval(syncClockAndStatus, 15000);
