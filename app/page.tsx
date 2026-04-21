"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import { supabase, type DayEntry } from "@/lib/supabase";

// ── helpers (Asia/Kolkata timezone-aware) ────────────────────────────────────
const TZ = "Asia/Kolkata";

/** Returns today's date as YYYY-MM-DD in Asia/Kolkata */
const todayIST = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()); // en-CA gives YYYY-MM-DD format
  return parts;
};

/** Human-readable date string in IST */
const fmt = (d: string) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(d + "T00:00:00+05:30"));

/** Last 7 days as YYYY-MM-DD in IST */
const last7 = (fromDate: string) => {
  const base = new Date(fromDate + "T12:00:00+05:30"); // noon IST to avoid DST edge
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base);
    d.setDate(d.getDate() - i);
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  });
};

// ── constants ─────────────────────────────────────────────────────────────────
const DEFAULT_QUOTA = 108;

// ── component ─────────────────────────────────────────────────────────────────
export default function Home() {
  const [currentDate, setCurrentDate] = useState(todayIST);
  const [entries, setEntries] = useState<Record<string, DayEntry>>({});
  const [quota, setQuota] = useState(DEFAULT_QUOTA);
  const [customAmt, setCustomAmt] = useState("");
  const [masterTotal, setMasterTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<"home" | "history" | "settings">("home");
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [editVal, setEditVal] = useState("");
  const [popDate, setPopDate] = useState<string | null>(null);
  const [settingsQuota, setSettingsQuota] = useState("");
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const todayStr = currentDate;
  const todayEntry = entries[todayStr];
  const todayCount = todayEntry?.count ?? 0;
  const todayQuota = todayEntry?.quota ?? quota;
  const progress = Math.min((todayCount / todayQuota) * 100, 100);
  const days = last7(todayStr);

  // ── midnight rollover check (every 30s) ────────────────────────────────────
  useEffect(() => {
    const interval = setInterval(() => {
      const now = todayIST();
      setCurrentDate((prev) => {
        if (prev !== now) return now; // date changed → triggers re-render & data reload
        return prev;
      });
    }, 30_000);
    return () => clearInterval(interval);
  }, []);

  // ── toast ──────────────────────────────────────────────────────────────────
  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2500);
  };

  // ── fetch data ─────────────────────────────────────────────────────────────
  const loadEntries = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from("daily_logs")
      .select("*")
      .in("log_date", days)
      .order("log_date", { ascending: false });

    if (data) {
      const map: Record<string, DayEntry> = {};
      data.forEach((e) => (map[e.log_date] = e));
      setEntries(map);
    }
    setLoading(false);
  }, [currentDate]); // eslint-disable-line

  const loadMasterTotal = useCallback(async () => {
    const { data } = await supabase.rpc("get_master_ledger_total");
    if (data !== null) setMasterTotal(data);
  }, []);

  const loadSettings = useCallback(async () => {
    const { data } = await supabase
      .from("app_settings")
      .select("daily_quota")
      .eq("id", 1)
      .single();
    if (data) {
      setQuota(data.daily_quota);
      setSettingsQuota(String(data.daily_quota));
    }
  }, []);

  useEffect(() => {
    loadEntries();
    loadMasterTotal();
    loadSettings();
  }, [loadEntries, loadMasterTotal, loadSettings]);

  // ── upsert helper ──────────────────────────────────────────────────────────
  const upsert = async (date: string, newCount: number) => {
    const countInt = Math.floor(newCount); // ensure integer
    setSaving(true);
    const { error } = await supabase.from("daily_logs").upsert(
      { log_date: date, count: countInt },
      { onConflict: "log_date" }
    );
    if (!error) {
      // optimistic local update
      setEntries((prev) => ({
        ...prev,
        [date]: { ...(prev[date] ?? { log_date: date, count: 0 }), log_date: date, count: countInt } as DayEntry,
      }));
      setPopDate(date);
      setTimeout(() => setPopDate(null), 400);
      // full re-fetch to keep everything in sync
      await Promise.all([loadEntries(), loadMasterTotal()]);
    }
    setSaving(false);
    return !error;
  };

  // ── add quota ──────────────────────────────────────────────────────────────
  const addQuota = async () => {
    const next = todayCount + quota;
    const ok = await upsert(todayStr, next);
    if (ok) showToast(`+${quota} added! 🌸`);
  };

  // ── add custom ─────────────────────────────────────────────────────────────
  const addCustom = async () => {
    const n = parseInt(customAmt);
    if (isNaN(n) || n <= 0) return;
    const next = todayCount + n;
    const ok = await upsert(todayStr, next);
    if (ok) { setCustomAmt(""); showToast(`+${n} added! 🌸`); }
  };

  // ── inline edit save ───────────────────────────────────────────────────────
  const saveEdit = async (date: string) => {
    const n = parseInt(editVal);
    if (isNaN(n) || n < 0) { setEditingDate(null); return; }
    const ok = await upsert(date, n);
    setEditingDate(null);
    if (ok) showToast("Updated ✓");
  };

  // ── save settings ──────────────────────────────────────────────────────────
  const saveSettings = async () => {
    const n = parseInt(settingsQuota);
    if (isNaN(n) || n <= 0) return;
    setSaving(true);
    await supabase.from("app_settings").upsert({ id: 1, daily_quota: n });
    setQuota(n);
    setSaving(false);
    showToast("Settings saved ✓");
  };

  // ── render ─────────────────────────────────────────────────────────────────
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "radial-gradient(ellipse at top, #2a0e00 0%, #0d0500 60%)",
        display: "flex",
        flexDirection: "column",
        maxWidth: 480,
        margin: "0 auto",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Decorative background petals */}
      <div
        aria-hidden
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          background:
            "radial-gradient(circle at 80% 20%, rgba(217,119,6,0.08) 0%, transparent 50%), " +
            "radial-gradient(circle at 20% 80%, rgba(225,29,72,0.06) 0%, transparent 50%)",
        }}
      />

      {/* ── HEADER ── */}
      <header
        style={{
          padding: "16px 20px 12px",
          display: "flex",
          alignItems: "center",
          gap: 12,
          borderBottom: "1px solid rgba(217,119,6,0.15)",
          backdropFilter: "blur(12px)",
          background: "rgba(13,5,0,0.6)",
          position: "sticky",
          top: 0,
          zIndex: 30,
        }}
      >
        <div className="animate-float" style={{ borderRadius: "50%", overflow: "hidden", width: 44, height: 44, border: "2px solid #d97706", flexShrink: 0 }}>
          <Image src="/radha.jpg" alt="Radha" width={44} height={44} style={{ objectFit: "cover", width: "100%", height: "100%" }} priority />
        </div>
        <div>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700, background: "linear-gradient(135deg, #fbbf24, #d97706, #fb7185)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
            Radha Naam
          </h1>
          <p style={{ margin: 0, fontSize: 11, color: "rgba(254,243,199,0.5)" }}>Daily Japa Ledger</p>
        </div>

      </header>

      {/* ── TABS ── */}
      <nav style={{ display: "flex", borderBottom: "1px solid rgba(217,119,6,0.12)", background: "rgba(13,5,0,0.4)" }}>
        {(["home", "history", "settings"] as const).map((t) => (
          <button
            key={t}
            id={`tab-${t}`}
            onClick={() => setTab(t)}
            style={{
              flex: 1,
              padding: "10px 0",
              background: "none",
              border: "none",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: tab === t ? 700 : 400,
              color: tab === t ? "#fbbf24" : "rgba(254,243,199,0.4)",
              borderBottom: tab === t ? "2px solid #d97706" : "2px solid transparent",
              transition: "all 0.2s",
              textTransform: "capitalize",
              letterSpacing: "0.03em",
            }}
          >
            {t === "home" ? "🌸 Today" : t === "history" ? "📜 History" : "⚙️ Settings"}
          </button>
        ))}
      </nav>

      {/* ── CONTENT ── */}
      <main style={{ flex: 1, overflowY: "auto", padding: "20px 16px 100px" }}>

        {/* ── HOME TAB ── */}
        {tab === "home" && (
          <div className="animate-fadeUp">
            {/* ── MASTER LEDGER TOTAL ── */}
            <div
              id="master-ledger-total"
              style={{
                textAlign: "center",
                marginBottom: 28,
                padding: "24px 16px 20px",
                borderRadius: 20,
                background: "linear-gradient(180deg, rgba(217,119,6,0.1) 0%, rgba(42,18,0,0.6) 100%)",
                border: "1px solid rgba(217,119,6,0.2)",
                position: "relative",
                overflow: "hidden",
              }}
            >
              {/* Shimmer overlay */}
              <div
                aria-hidden
                style={{
                  position: "absolute",
                  inset: 0,
                  background: "linear-gradient(90deg, transparent 0%, rgba(251,191,36,0.06) 50%, transparent 100%)",
                  backgroundSize: "200% 100%",
                  animation: "shimmer 3s ease-in-out infinite",
                  pointerEvents: "none",
                }}
              />
              <p style={{
                margin: "0 0 6px",
                fontSize: 11,
                fontWeight: 600,
                color: "rgba(254,243,199,0.45)",
                letterSpacing: "0.18em",
                textTransform: "uppercase",
              }}>
                Master Ledger Total
              </p>
              <p
                className={masterTotal !== null ? "animate-countPop" : ""}
                key={masterTotal}
                style={{
                  margin: 0,
                  fontSize: 52,
                  fontWeight: 900,
                  lineHeight: 1.1,
                  letterSpacing: "-0.03em",
                  background: "linear-gradient(135deg, #fbbf24 0%, #d97706 40%, #fb7185 100%)",
                  WebkitBackgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                }}
              >
                {masterTotal !== null ? masterTotal.toLocaleString("en-IN") : "…"}
              </p>
              <p style={{ margin: "6px 0 0", fontSize: 12, color: "rgba(254,243,199,0.35)" }}>
                lifetime japa count 🌸
              </p>
            </div>

            {/* Today's date */}
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "rgba(254,243,199,0.5)", textAlign: "center" }}>
              {fmt(todayStr)}
            </p>

            {/* Big count circle */}
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: 28 }}>
              <div
                className={`animate-glow${popDate === todayStr ? " animate-countPop" : ""}`}
                style={{
                  width: 180,
                  height: 180,
                  borderRadius: "50%",
                  border: "3px solid #d97706",
                  background: "radial-gradient(circle, #2a1200 0%, #1a0a00 100%)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                }}
              >
                {/* SVG progress ring */}
                <svg style={{ position: "absolute", inset: -4, width: "calc(100% + 8px)", height: "calc(100% + 8px)" }} viewBox="0 0 200 200">
                  <circle cx="100" cy="100" r="96" fill="none" stroke="rgba(217,119,6,0.15)" strokeWidth="4" />
                  <circle
                    cx="100" cy="100" r="96" fill="none"
                    stroke="url(#grad)" strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={`${2 * Math.PI * 96}`}
                    strokeDashoffset={`${2 * Math.PI * 96 * (1 - progress / 100)}`}
                    transform="rotate(-90 100 100)"
                    style={{ transition: "stroke-dashoffset 0.6s ease" }}
                  />
                  <defs>
                    <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#d97706" />
                      <stop offset="100%" stopColor="#fb7185" />
                    </linearGradient>
                  </defs>
                </svg>
                <span style={{ fontSize: 48, fontWeight: 800, color: "#fef3c7", lineHeight: 1, letterSpacing: "-0.03em" }}>
                  {loading ? "…" : todayCount.toLocaleString("en-IN")}
                </span>
                <span style={{ fontSize: 12, color: "rgba(254,243,199,0.5)", marginTop: 4 }}>
                  / {todayQuota.toLocaleString("en-IN")} today
                </span>
              </div>

              {/* Progress % */}
              <p style={{ marginTop: 12, fontSize: 13, color: progress >= 100 ? "#4ade80" : "#fbbf24", fontWeight: 600 }}>
                {progress >= 100 ? "🎉 Daily quota complete!" : `${Math.round(progress)}% of daily quota`}
              </p>
            </div>

            {/* Quick add quota button */}
            <button
              id="btn-add-quota"
              onClick={addQuota}
              disabled={saving}
              style={{
                width: "100%",
                padding: "16px",
                borderRadius: 16,
                border: "none",
                background: "linear-gradient(135deg, #d97706, #92400e)",
                color: "#fef3c7",
                fontSize: 17,
                fontWeight: 700,
                cursor: saving ? "not-allowed" : "pointer",
                opacity: saving ? 0.7 : 1,
                transition: "transform 0.15s, opacity 0.2s",
                boxShadow: "0 4px 24px rgba(217,119,6,0.35)",
                marginBottom: 12,
                letterSpacing: "0.02em",
              }}
              onMouseDown={(e) => (e.currentTarget.style.transform = "scale(0.97)")}
              onMouseUp={(e) => (e.currentTarget.style.transform = "scale(1)")}
            >
              + {quota} (Daily Quota)
            </button>

            {/* Custom amount */}
            <div style={{ display: "flex", gap: 8 }}>
              <input
                id="input-custom-amt"
                type="number"
                inputMode="numeric"
                value={customAmt}
                onChange={(e) => setCustomAmt(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addCustom()}
                placeholder="Custom amount…"
                style={{
                  flex: 1,
                  padding: "14px 16px",
                  borderRadius: 12,
                  border: "1px solid rgba(217,119,6,0.3)",
                  background: "rgba(42,18,0,0.8)",
                  color: "#fef3c7",
                  fontSize: 15,
                  outline: "none",
                }}
              />
              <button
                id="btn-add-custom"
                onClick={addCustom}
                disabled={saving || !customAmt}
                style={{
                  padding: "14px 20px",
                  borderRadius: 12,
                  border: "1px solid rgba(217,119,6,0.4)",
                  background: "rgba(217,119,6,0.15)",
                  color: "#fbbf24",
                  fontSize: 15,
                  fontWeight: 700,
                  cursor: "pointer",
                  transition: "background 0.2s",
                  whiteSpace: "nowrap",
                }}
              >
                + Add
              </button>
            </div>

            {/* Mantra reminder */}
            <div style={{ marginTop: 24, padding: "14px 16px", borderRadius: 12, background: "rgba(217,119,6,0.06)", border: "1px solid rgba(217,119,6,0.12)", textAlign: "center" }}>
              <p style={{ margin: 0, fontSize: 14, color: "rgba(254,243,199,0.6)", fontStyle: "italic", lineHeight: 1.6 }}>
                🌸 राधे राधे राधे राधे राधे राधे राधे 🌸
              </p>
            </div>
          </div>
        )}

        {/* ── HISTORY TAB ── */}
        {tab === "history" && (
          <div className="animate-fadeUp">
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "rgba(254,243,199,0.4)" }}>Last 7 days</p>
            {loading ? (
              <div style={{ textAlign: "center", padding: 40, color: "rgba(254,243,199,0.3)" }}>Loading…</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {days.map((d, i) => {
                  const e = entries[d];
                  const cnt = e?.count ?? 0;
                  const q = e?.quota ?? quota;
                  const pct = Math.min((cnt / q) * 100, 100);
                  const isToday = d === todayStr;
                  return (
                    <div
                      key={d}
                      className="animate-fadeUp"
                      style={{
                        animationDelay: `${i * 0.06}s`,
                        padding: "14px 16px",
                        borderRadius: 14,
                        border: `1px solid ${isToday ? "rgba(217,119,6,0.5)" : "rgba(217,119,6,0.15)"}`,
                        background: isToday ? "rgba(217,119,6,0.08)" : "rgba(42,18,0,0.5)",
                        display: "flex",
                        alignItems: "center",
                        gap: 12,
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: isToday ? "#fbbf24" : "#fef3c7" }}>
                            {fmt(d)}{isToday && " (Today)"}
                          </span>
                          {pct >= 100 && <span style={{ fontSize: 11, color: "#4ade80" }}>✓</span>}
                        </div>
                        <div style={{ height: 4, borderRadius: 2, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                          <div style={{ height: "100%", width: `${pct}%`, background: "linear-gradient(90deg, #d97706, #fb7185)", borderRadius: 2, transition: "width 0.5s ease" }} />
                        </div>
                      </div>
                      {editingDate === d ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <input
                            type="number"
                            value={editVal}
                            onChange={(e) => setEditVal(e.target.value)}
                            onKeyDown={(e) => e.key === "Enter" && saveEdit(d)}
                            autoFocus
                            style={{
                              width: 72,
                              padding: "6px 8px",
                              borderRadius: 8,
                              border: "1px solid #d97706",
                              background: "#1a0a00",
                              color: "#fef3c7",
                              fontSize: 14,
                              outline: "none",
                            }}
                          />
                          <button id={`btn-save-${d}`} onClick={() => saveEdit(d)} style={{ padding: "6px 10px", borderRadius: 8, border: "none", background: "#d97706", color: "#fff", cursor: "pointer", fontSize: 13 }}>✓</button>
                          <button id={`btn-cancel-${d}`} onClick={() => setEditingDate(null)} style={{ padding: "6px 10px", borderRadius: 8, border: "none", background: "rgba(255,255,255,0.1)", color: "#fff", cursor: "pointer", fontSize: 13 }}>✕</button>
                        </div>
                      ) : (
                        <div style={{ textAlign: "right", flexShrink: 0 }}>
                          <button
                            id={`btn-edit-${d}`}
                            onClick={() => { setEditingDate(d); setEditVal(String(cnt)); }}
                            style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }}
                          >
                            <span style={{ fontSize: 20, fontWeight: 800, color: cnt > 0 ? "#fbbf24" : "rgba(254,243,199,0.2)" }}>
                              {cnt.toLocaleString("en-IN")}
                            </span>
                            <br />
                            <span style={{ fontSize: 10, color: "rgba(254,243,199,0.35)" }}>tap to edit</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ── SETTINGS TAB ── */}
        {tab === "settings" && (
          <div className="animate-fadeUp">
            <p style={{ margin: "0 0 20px", fontSize: 13, color: "rgba(254,243,199,0.4)" }}>Configure your practice</p>

            <div style={{ padding: "20px", borderRadius: 16, border: "1px solid rgba(217,119,6,0.2)", background: "rgba(42,18,0,0.5)", marginBottom: 16 }}>
              <label style={{ display: "block", fontSize: 13, color: "rgba(254,243,199,0.6)", marginBottom: 8, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase" }}>
                Daily Quota (Naam count)
              </label>
              <input
                id="input-daily-quota"
                type="number"
                inputMode="numeric"
                value={settingsQuota}
                onChange={(e) => setSettingsQuota(e.target.value)}
                style={{
                  width: "100%",
                  padding: "14px 16px",
                  borderRadius: 10,
                  border: "1px solid rgba(217,119,6,0.35)",
                  background: "#1a0a00",
                  color: "#fef3c7",
                  fontSize: 20,
                  fontWeight: 700,
                  outline: "none",
                  marginBottom: 14,
                }}
              />
              <button
                id="btn-save-settings"
                onClick={saveSettings}
                disabled={saving}
                style={{
                  width: "100%",
                  padding: "14px",
                  borderRadius: 10,
                  border: "none",
                  background: "linear-gradient(135deg, #d97706, #92400e)",
                  color: "#fef3c7",
                  fontSize: 15,
                  fontWeight: 700,
                  cursor: saving ? "not-allowed" : "pointer",
                  opacity: saving ? 0.7 : 1,
                  boxShadow: "0 4px 16px rgba(217,119,6,0.3)",
                }}
              >
                {saving ? "Saving…" : "Save Settings"}
              </button>
            </div>

            <div style={{ padding: "16px", borderRadius: 12, border: "1px solid rgba(217,119,6,0.1)", background: "rgba(42,18,0,0.3)", textAlign: "center" }}>
              <Image src="/radha.jpg" alt="Radha" width={80} height={80} style={{ borderRadius: "50%", border: "2px solid #d97706", objectFit: "cover" }} />
              <p style={{ margin: "12px 0 0", fontSize: 13, color: "rgba(254,243,199,0.4)", fontStyle: "italic" }}>
                राधे राधे 🌸
              </p>
            </div>
          </div>
        )}
      </main>

      {/* ── TOAST ── */}
      {toastMsg && (
        <div
          style={{
            position: "fixed",
            bottom: 80,
            left: "50%",
            transform: "translateX(-50%)",
            background: "rgba(217,119,6,0.95)",
            color: "#fff",
            padding: "10px 22px",
            borderRadius: 24,
            fontSize: 14,
            fontWeight: 600,
            zIndex: 100,
            backdropFilter: "blur(8px)",
            boxShadow: "0 4px 20px rgba(217,119,6,0.5)",
            whiteSpace: "nowrap",
          }}
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
