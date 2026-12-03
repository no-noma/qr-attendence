const express = require("express");
const cors = require("cors");
const QRCode = require("qrcode");
const fs = require("fs");
const path = require("path");
const students = require("./data/students");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, "data");
const ATTENDANCE_FILE = path.join(DATA_DIR, "attendance.json");

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(ATTENDANCE_FILE)) {
  fs.writeFileSync(ATTENDANCE_FILE, JSON.stringify([], null, 2), "utf8");
}

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Қазақстан уақыты (UTC+5) бойынша ағымдағы минутты есептеу
function getAlmatyNow() {
  const now = new Date();
  const almatyStr = now.toLocaleString("en-CA", {
    timeZone: "Asia/Almaty",
    hour12: false
  });
  // almatyStr формат: "YYYY-MM-DD, HH:MM:SS"
  const [datePart, timePart] = almatyStr.split(", ");
  const [hh, mm] = timePart.split(":").map(Number);
  const minutesSinceMidnight = hh * 60 + mm;
  return {
    date: datePart,
    timeString: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`,
    minutes: minutesSinceMidnight
  };
}

// Сабақ кестесі (08:00 - 13:15)
// Әр пар 90 мин (ішінде 45 мин + 5 мин үзіліс), 1-пардан кейін 10 мин, 2-пардан кейін 20 мин үзіліс
const SCHEDULE = [
  { type: "pair", pairNo: 1, label: "1-пар (А блок)", start: 8 * 60, end: 8 * 60 + 45, lateAfterMin: 10 },
  { type: "break", label: "Ішкі үзіліс (5 мин)", start: 8 * 60 + 45, end: 8 * 60 + 50 },
  { type: "pair", pairNo: 1, label: "1-пар (Б блок)", start: 8 * 60 + 50, end: 9 * 60 + 35, lateAfterMin: 10 },
  { type: "break", label: "1-пардан кейінгі үзіліс (10 мин)", start: 9 * 60 + 35, end: 9 * 60 + 45 },
  { type: "pair", pairNo: 2, label: "2-пар (А блок)", start: 9 * 60 + 45, end: 10 * 60 + 30, lateAfterMin: 10 },
  { type: "break", label: "Ішкі үзіліс (5 мин)", start: 10 * 60 + 30, end: 10 * 60 + 35 },
  { type: "pair", pairNo: 2, label: "2-пар (Б блок)", start: 10 * 60 + 35, end: 11 * 60 + 20, lateAfterMin: 10 },
  { type: "break", label: "2-пардан кейінгі үзіліс (20 мин)", start: 11 * 60 + 20, end: 11 * 60 + 40 },
  { type: "pair", pairNo: 3, label: "3-пар (А блок)", start: 11 * 60 + 40, end: 12 * 60 + 25, lateAfterMin: 10 },
  { type: "break", label: "Ішкі үзіліс (5 мин)", start: 12 * 60 + 25, end: 12 * 60 + 30 },
  { type: "pair", pairNo: 3, label: "3-пар (Б блок)", start: 12 * 60 + 30, end: 13 * 60 + 15, lateAfterMin: 10 }
];

function evaluateClassStatus(minutes) {
  const dayStart = 8 * 60;      // 08:00
  const dayEnd = 13 * 60 + 15;   // 13:15

  if (minutes < dayStart) {
    return {
      canMark: false,
      status: "NOT_STARTED",
      message: "Сабақ әлі басталған жоқ (08:00-де басталады)"
    };
  }

  if (minutes > dayEnd) {
    return {
      canMark: false,
      status: "ENDED",
      message: "Сабақ уақытысы бітті"
    };
  }

  for (const slot of SCHEDULE) {
    if (minutes >= slot.start && minutes < slot.end) {
      if (slot.type === "break") {
        return {
          canMark: false,
          status: "BREAK",
          message: `Қазір ${slot.label}. Белгілеу келесі сабақта ашылады.`
        };
      }

      // Сабақ уақыты
      const pairFullStart =
        slot.pairNo === 1 ? 8 * 60 : slot.pairNo === 2 ? 9 * 60 + 45 : 11 * 60 + 40;
      const elapsed = minutes - pairFullStart;
      const isLate = elapsed > slot.lateAfterMin;

      return {
        canMark: true,
        pairNo: slot.pairNo,
        pairLabel: `${slot.pairNo}-пар`,
        status: isLate ? "LATE" : "ON_TIME",
        message: isLate ? "Кешіккені" : "Келгені"
      };
    }
  }

  return {
    canMark: false,
    status: "ENDED",
    message: "Сабақ уақытысы бітті"
  };
}

function readAttendance() {
  try {
    const raw = fs.readFileSync(ATTENDANCE_FILE, "utf8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeAttendance(records) {
  fs.writeFileSync(ATTENDANCE_FILE, JSON.stringify(records, null, 2), "utf8");
}

// Ұзақ мерзімді сессия токені (QR өшпей ұзақ тұру үшін)
let currentSessionToken = "SESSION-LONG-TERM-2026";

app.get("/api/health", (req, res) => {
  res.json({ ok: true });
});

app.get("/api/students", (req, res) => {
  const { group, search } = req.query;
  let list = students;

  if (group && group !== "ALL") {
    list = list.filter((s) => s.group === group);
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      (s) => s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)
    );
  }

  res.json(list);
});

app.get("/api/qr", async (req, res) => {
  try {
    const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
    const host = req.get("host");
    const baseUrl = `${proto}://${host}`;
    const scanUrl = `${baseUrl}/?token=${encodeURIComponent(currentSessionToken)}&scan=1`;

    const qrDataUrl = await QRCode.toDataURL(scanUrl, {
      width: 360,
      margin: 2,
      color: {
        dark: "#0f172a",
        light: "#ffffff"
      }
    });

    const now = getAlmatyNow();
    const statusInfo = evaluateClassStatus(now.minutes);

    res.json({
      qrDataUrl,
      scanUrl,
      sessionToken: currentSessionToken,
      serverTime: now.timeString,
      date: now.date,
      classStatus: statusInfo
    });
  } catch (err) {
    res.status(500).json({ error: "QR-код жасау кезінде қате шықты" });
  }
});

app.post("/api/qr/rotate", (req, res) => {
  currentSessionToken = `SESSION-${Date.now()}`;
  res.json({ ok: true, sessionToken: currentSessionToken });
});

app.post("/api/attendance", (req, res) => {
  const { studentId, token } = req.body;

  if (!studentId) {
    return res.status(400).json({ error: "Студент таңдалмаған" });
  }

  if (token && token !== currentSessionToken) {
    return res.status(400).json({ error: "QR сессиясы жаңартылған. Бетті жаңартыңыз." });
  }

  const student = students.find((s) => s.id === studentId);
  if (!student) {
    return res.status(404).json({ error: "Студент табылмады" });
  }

  const now = getAlmatyNow();
  const statusInfo = evaluateClassStatus(now.minutes);

  if (!statusInfo.canMark) {
    return res.status(400).json({
      error: statusInfo.message,
      status: statusInfo.status,
      student
    });
  }

  const records = readAttendance();
  const alreadyMarked = records.find(
    (r) =>
      r.studentId === student.id &&
      r.date === now.date &&
      r.pairNo === statusInfo.pairNo
  );

  if (alreadyMarked) {
    return res.status(409).json({
      error: `${student.name} (${student.id}) ${statusInfo.pairLabel} бойынша бұрын белгіленген (${alreadyMarked.statusText} — ${alreadyMarked.time})`,
      record: alreadyMarked
    });
  }

  const newRecord = {
    id: `ATT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    studentId: student.id,
    studentName: student.name,
    group: student.group,
    pairNo: statusInfo.pairNo,
    pairLabel: statusInfo.pairLabel,
    status: statusInfo.status,
    statusText: statusInfo.message,
    time: now.timeString,
    date: now.date
  };

  records.unshift(newRecord);
  writeAttendance(records);

  res.status(201).json({
    ok: true,
    record: newRecord
  });
});

app.get("/api/attendance", (req, res) => {
  const { group, date } = req.query;
  const now = getAlmatyNow();
  const targetDate = date || now.date;

  let records = readAttendance().filter((r) => r.date === targetDate);
  if (group && group !== "ALL") {
    records = records.filter((r) => r.group === group);
  }

  const stats = {
    totalStudents: group && group !== "ALL" ? 25 : students.length,
    presentCount: records.filter((r) => r.status === "ON_TIME").length,
    lateCount: records.filter((r) => r.status === "LATE").length,
    totalMarked: records.length
  };

  res.json({
    date: targetDate,
    serverTime: now.timeString,
    classStatus: evaluateClassStatus(now.minutes),
    stats,
    records
  });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
