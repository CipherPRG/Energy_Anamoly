import { useState, useEffect, useCallback } from "react";

const API = "http://localhost:8000";

// ── Design tokens ─────────────────────────────────────────────────────────────
const C = {
  bg:       "#0a0e1a",
  surface:  "#111827",
  card:     "#1a2235",
  border:   "#1e2d45",
  text:     "#e2e8f0",
  muted:    "#64748b",
  normal:   "#22c55e",
  warning:  "#f59e0b",
  critical: "#ef4444",
  purple:   "#a855f7",
  blue:     "#3b82f6",
  cyan:     "#06b6d4",
};

const STATUS_CFG = {
  NORMAL:   { color: C.normal,   bg: "#052e16", border: "#14532d", icon: "●", label: "NORMAL"   },
  WARNING:  { color: C.warning,  bg: "#431407", border: "#7c2d12", icon: "▲", label: "WARNING"  },
  CRITICAL: { color: C.critical, bg: "#450a0a", border: "#7f1d1d", icon: "■", label: "CRITICAL" },
};

const COMP_COLOR = { NORMAL: C.normal, HIGH: C.warning, CRITICAL: C.critical };

// ── Helpers ───────────────────────────────────────────────────────────────────
const fmt  = (v, u="") => v != null ? `${v}${u}` : "—";
const ago  = iso => { if (!iso) return ""; const s=Math.floor((Date.now()-new Date(iso))/1000); return s<60?`${s}s ago`:s<3600?`${Math.floor(s/60)}m ago`:`${Math.floor(s/3600)}h ago`; };
const clamp= (v,lo,hi)=>Math.max(lo,Math.min(hi,v));

// ── Gauge bar ─────────────────────────────────────────────────────────────────
function Bar({ label, value, max=100, unit="%", warn, crit, showLimits=false }) {
  const pct   = clamp(Math.round((value/max)*100),0,100);
  const color = value>=crit ? C.critical : value>=warn ? C.warning : C.normal;
  return (
    <div style={{ marginBottom:10 }}>
      <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, marginBottom:3 }}>
        <span style={{ color:C.muted }}>{label}</span>
        <span style={{ color, fontWeight:700 }}>{fmt(value,unit)}</span>
      </div>
      <div style={{ background:"#0f172a", borderRadius:4, height:6, overflow:"hidden" }}>
        <div style={{ width:`${pct}%`, height:"100%", background:color, borderRadius:4, transition:"width 0.8s ease" }} />
      </div>
      {showLimits && (
        <div style={{ display:"flex", justifyContent:"space-between", fontSize:10, color:"#334155", marginTop:2 }}>
          <span>0{unit}</span><span style={{color:C.warning}}>{warn}{unit}</span>
          <span style={{color:C.critical}}>{crit}{unit}</span><span>{max}{unit}</span>
        </div>
      )}
    </div>
  );
}

// ── Health ring ───────────────────────────────────────────────────────────────
function HealthRing({ score }) {
  const r=22, circ=2*Math.PI*r;
  const dash = (score/100)*circ;
  const color = score>=70?C.normal:score>=40?C.warning:C.critical;
  return (
    <svg width={56} height={56} style={{ transform:"rotate(-90deg)" }}>
      <circle cx={28} cy={28} r={r} fill="none" stroke="#1e2d45" strokeWidth={5}/>
      <circle cx={28} cy={28} r={r} fill="none" stroke={color} strokeWidth={5}
        strokeDasharray={`${dash} ${circ}`} strokeLinecap="round"
        style={{ transition:"stroke-dasharray 0.8s ease" }}/>
      <text x={28} y={32} textAnchor="middle" fontSize={13} fontWeight={800}
        fill={color} style={{ transform:"rotate(90deg)", transformOrigin:"28px 28px" }}>
        {score}
      </text>
    </svg>
  );
}

// ── Sparkline ─────────────────────────────────────────────────────────────────
function Spark({ data, metricKey, color="#3b82f6", height=36, width=140 }) {
  if (!data || data.length < 2) return <div style={{ width, height, background:"#0f172a", borderRadius:4 }}/>;
  const vals = data.map(d=>d[metricKey]||0);
  const mn=Math.min(...vals), mx=Math.max(...vals)||1, rng=mx-mn||1;
  const pad=3, W=width-pad*2, H=height-pad*2;
  const pts = vals.map((v,i)=>`${pad+i/(vals.length-1)*W},${pad+H-((v-mn)/rng)*H}`).join(" ");
  return (
    <svg width={width} height={height}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round"/>
    </svg>
  );
}

// ── Component power breakdown ─────────────────────────────────────────────────
function ComponentPanel({ components }) {
  if (!components || components.length === 0) return null;
  const icons = { cpu_power_w:"🖥️", memory_power_w:"💾", storage_power_w:"💿", cooling_power_w:"🌡️" };
  const names = { cpu_power_w:"CPU", memory_power_w:"Memory", storage_power_w:"Storage", cooling_power_w:"Cooling" };

  return (
    <div style={{ marginTop:14 }}>
      <div style={{ fontSize:11, color:C.muted, fontWeight:600, letterSpacing:1, marginBottom:8, textTransform:"uppercase" }}>
        Component Power Draw
      </div>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
        {components.map(c => {
          const cc = COMP_COLOR[c.status] || C.normal;
          const devColor = c.deviation_pct > 0 ? (c.deviation_pct > 20 ? C.critical : C.warning) : C.normal;
          return (
            <div key={c.name} style={{
              background:"#0f172a", borderRadius:8, padding:"10px 12px",
              border:`1px solid ${c.status!=="NORMAL"?cc+"44":"#1e2d45"}`,
            }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:6 }}>
                <span style={{ fontSize:12, color:C.muted }}>{icons[c.name]} {names[c.name]}</span>
                <span style={{ fontSize:11, color:cc, fontWeight:700 }}>{c.status}</span>
              </div>
              <div style={{ fontSize:18, fontWeight:800, color:cc }}>{c.value_w}W</div>
              <div style={{ fontSize:11, color:devColor, marginTop:2 }}>
                {c.deviation_pct > 0 ? "+" : ""}{c.deviation_pct}% vs baseline ({c.baseline_w}W)
              </div>
              {c.suggestions && c.suggestions.length > 0 && (
                <div style={{ marginTop:8, fontSize:11, color:"#94a3b8", borderTop:"1px solid #1e2d45", paddingTop:6 }}>
                  💡 {c.suggestions[0]}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Server card ───────────────────────────────────────────────────────────────
function ServerCard({ server, histData }) {
  const [expanded, setExpanded] = useState(false);
  const cfg = STATUS_CFG[server.overall_status] || STATUS_CFG.NORMAL;
  const last20 = (histData||[]).slice(-20);

  return (
    <div style={{
      background: C.card, borderRadius:14, overflow:"hidden",
      border:`1px solid ${server.is_alert ? cfg.color+"66" : C.border}`,
      boxShadow: server.is_alert ? `0 0 24px ${cfg.color}22` : "none",
      transition:"box-shadow 0.4s",
      flex:"1 1 320px", minWidth:300,
    }}>
      {/* Header bar */}
      <div style={{ background:cfg.bg, borderBottom:`1px solid ${cfg.border}`, padding:"14px 18px" }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
          <div>
            <div style={{ display:"flex", alignItems:"center", gap:10 }}>
              <span style={{ color:cfg.color, fontSize:10, animation: server.is_alert?"pulse 1s infinite":undefined }}>
                {cfg.icon}
              </span>
              <span style={{ fontSize:16, fontWeight:800, color:C.text }}>Server {server.server_id}</span>
              <span style={{ fontSize:11, color:C.muted }}>{server.server_type}</span>
            </div>
            <div style={{ display:"flex", gap:8, marginTop:6, flexWrap:"wrap" }}>
              <span style={{ fontSize:11, fontWeight:700, color:cfg.color,
                background:`${cfg.color}20`, padding:"2px 10px", borderRadius:99, border:`1px solid ${cfg.color}40` }}>
                {cfg.label}
              </span>
              {server.is_busy_hour ? (
                <span style={{ fontSize:11, color:C.cyan, background:`${C.cyan}15`, padding:"2px 10px", borderRadius:99 }}>
                  🕐 Business Hours
                </span>
              ) : (
                <span style={{ fontSize:11, color:C.muted, background:"#1e2d45", padding:"2px 10px", borderRadius:99 }}>
                  🌙 Off Hours
                </span>
              )}
              {server.sustained_alert && (
                <span style={{ fontSize:11, color:C.purple, background:`${C.purple}20`, padding:"2px 10px", borderRadius:99 }}>
                  ⚠ Sustained 15min+
                </span>
              )}
            </div>
          </div>
          <div style={{ textAlign:"right" }}>
            <HealthRing score={server.health_score||0}/>
            <div style={{ fontSize:10, color:C.muted, marginTop:2 }}>{ago(server.timestamp)}</div>
          </div>
        </div>
      </div>

      {/* Metrics */}
      <div style={{ padding:"16px 18px" }}>
        {/* Power summary row */}
        <div style={{ display:"flex", gap:10, marginBottom:14, flexWrap:"wrap" }}>
          {[
            { label:"Total Power", value:server.total_power_w, unit:"W", color:server.total_power_w>300?C.critical:server.total_power_w>240?C.warning:C.normal },
            { label:"CPU Temp",    value:server.cpu_temp_celsius, unit:"°C", color:server.cpu_temp_celsius>85?C.critical:server.cpu_temp_celsius>75?C.warning:C.normal },
            { label:"Requests",    value:server.active_requests, unit:"", color:C.cyan },
            { label:"RF Conf",     value:`${server.confidence}%`, unit:"", color:C.blue },
          ].map(m=>(
            <div key={m.label} style={{ background:"#0f172a", borderRadius:8, padding:"8px 12px", flex:"1 1 80px", textAlign:"center" }}>
              <div style={{ fontSize:16, fontWeight:800, color:m.color }}>{m.value}{m.unit}</div>
              <div style={{ fontSize:10, color:C.muted, marginTop:2 }}>{m.label}</div>
            </div>
          ))}
        </div>

        {/* Bars */}
        <Bar label="CPU Utilization" value={server.cpu_utilization_pct}    max={100} unit="%" warn={80} crit={93} showLimits />
        <Bar label="Memory Usage"    value={server.memory_utilization_pct} max={100} unit="%" warn={80} crit={90} />
        <Bar label="Total Power"     value={server.total_power_w}           max={350} unit="W" warn={240} crit={320} />
        <Bar label="Disk I/O"        value={server.disk_io_mbps}            max={600} unit=" MB/s" warn={400} crit={550} />

        {/* Sparkline */}
        {last20.length > 1 && (
          <div style={{ marginTop:12 }}>
            <div style={{ fontSize:10, color:C.muted, marginBottom:4 }}>Total Power (last 20 readings)</div>
            <Spark data={last20} metricKey="total_power_w"
              color={server.is_alert?cfg.color:C.blue} width={280} height={40}/>
          </div>
        )}

        {/* Expand/collapse */}
        <button onClick={()=>setExpanded(e=>!e)} style={{
          marginTop:12, width:"100%", background:"#0f172a", border:"1px solid #1e2d45",
          borderRadius:6, padding:"7px", color:C.muted, cursor:"pointer", fontSize:12, fontWeight:600,
        }}>
          {expanded ? "▲ Hide Details" : "▼ Component Breakdown & Fixes"}
        </button>

        {expanded && (
          <div style={{ marginTop:12 }}>
            <ComponentPanel components={server.components}/>

            {/* Trend prediction */}
            {server.trend_prediction && Object.keys(server.trend_prediction).length > 0 && (
              <div style={{ marginTop:14, background:"#0f172a", borderRadius:8, padding:"12px 14px" }}>
                <div style={{ fontSize:11, color:C.muted, fontWeight:600, marginBottom:8, letterSpacing:1, textTransform:"uppercase" }}>
                  Trend Prediction (next 5 min)
                </div>
                {Object.entries(server.trend_prediction).map(([k,t])=>(
                  <div key={k} style={{ display:"flex", justifyContent:"space-between", fontSize:12, marginBottom:4 }}>
                    <span style={{ color:C.muted }}>{k.replace(/_/g," ")}</span>
                    <span style={{ color:t.direction==="rising"?C.critical:t.direction==="falling"?C.normal:C.muted, fontWeight:600 }}>
                      {t.direction==="rising"?"↑":t.direction==="falling"?"↓":"→"} {t.projected}
                      {k.includes("power")?" W":"%"} projected
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Explanation */}
            {server.explanation && (
              <div style={{ marginTop:12, background:"#0f172a", borderRadius:8, padding:"12px 14px",
                border:`1px solid ${cfg.color}33` }}>
                <div style={{ fontSize:11, color:C.muted, fontWeight:600, marginBottom:6, letterSpacing:1, textTransform:"uppercase" }}>
                  Why this alert?
                </div>
                <div style={{ fontSize:12, color:"#94a3b8", lineHeight:1.7 }}>{server.explanation}</div>
              </div>
            )}

            {/* All suggestions */}
            {server.suggestions && server.suggestions.length > 0 && (
              <div style={{ marginTop:12, background:"#0f172a", borderRadius:8, padding:"12px 14px" }}>
                <div style={{ fontSize:11, color:C.muted, fontWeight:600, marginBottom:8, letterSpacing:1, textTransform:"uppercase" }}>
                  🔧 Recommended Actions
                </div>
                {server.suggestions.slice(0,5).map((s,i)=>(
                  <div key={i} style={{ display:"flex", gap:8, marginBottom:6, fontSize:12, color:"#94a3b8" }}>
                    <span style={{ color:C.cyan, flexShrink:0 }}>{i+1}.</span>
                    <span>{s}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Alert feed ────────────────────────────────────────────────────────────────
function AlertFeed({ alerts }) {
  if (!alerts || alerts.length === 0) return (
    <div style={{ color:C.muted, fontSize:13, padding:"16px 0" }}>No recent alerts.</div>
  );
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:8, maxHeight:320, overflowY:"auto" }}>
      {[...alerts].reverse().slice(0,20).map((a,i)=>{
        const cfg = STATUS_CFG[a.status]||STATUS_CFG.NORMAL;
        return (
          <div key={i} style={{
            background:C.card, border:`1px solid ${cfg.border}`,
            borderLeft:`4px solid ${cfg.color}`, borderRadius:8, padding:"10px 14px",
          }}>
            <div style={{ display:"flex", justifyContent:"space-between", fontSize:12 }}>
              <span style={{ color:cfg.color, fontWeight:700 }}>{cfg.icon} {a.server_id} — {a.status}</span>
              <span style={{ color:C.muted }}>{ago(a.timestamp)}</span>
            </div>
            <div style={{ fontSize:11, color:"#64748b", marginTop:4, lineHeight:1.5 }}>{a.explanation?.slice(0,120)}…</div>
            {a.sustained && <div style={{ fontSize:11, color:C.purple, marginTop:4 }}>⚠ Sustained off-hours anomaly</div>}
          </div>
        );
      })}
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [status,   setStatus]   = useState(null);
  const [history,  setHistory]  = useState({});
  const [alerts,   setAlerts]   = useState([]);
  const [error,    setError]    = useState(null);
  const [loading,  setLoading]  = useState(false);
  const [countdown,setCountdown]= useState(30);
  const [tab,      setTab]      = useState("dashboard");

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, hRes, aRes] = await Promise.all([
        fetch(`${API}/api/status`),
        fetch(`${API}/api/history?limit=30`),
        fetch(`${API}/api/alerts?limit=30`),
      ]);
      if (!sRes.ok) throw new Error(`HTTP ${sRes.status}`);
      const [s, h, a] = await Promise.all([sRes.json(), hRes.json(), aRes.json()]);
      setStatus(s);
      setHistory(h);
      setAlerts(a.alerts||[]);
      setError(null);
      setCountdown(30);
    } catch(e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchAll(); const iv=setInterval(fetchAll,30000); return ()=>clearInterval(iv); }, [fetchAll]);
  useEffect(() => { const t=setInterval(()=>setCountdown(c=>c<=1?30:c-1),1000); return ()=>clearInterval(t); }, []);

  const servers  = status?.servers||[];
  const alerting = servers.filter(s=>s.is_alert);
  const summary  = status?.summary||{};

  return (
    <div style={{ fontFamily:"'Inter','Segoe UI',monospace", background:C.bg, minHeight:"100vh", color:C.text }}>

      {/* ── Top nav ── */}
      <div style={{ background:"#060d18", borderBottom:`1px solid ${C.border}`, padding:"0 28px",
        display:"flex", alignItems:"center", justifyContent:"space-between", height:58 }}>
        <div style={{ display:"flex", alignItems:"center", gap:14 }}>
          <span style={{ fontSize:20 }}>⚡</span>
          <div>
            <div style={{ fontSize:15, fontWeight:800, letterSpacing:0.5, color:C.text }}>
              POWER EMERGENCY MONITOR
            </div>
            <div style={{ fontSize:10, color:C.muted, letterSpacing:1 }}>
              NOC DASHBOARD · RF MODEL · LIVE
            </div>
          </div>
          {/* Nav tabs */}
          <div style={{ display:"flex", gap:4, marginLeft:24 }}>
            {["dashboard","alerts"].map(t=>(
              <button key={t} onClick={()=>setTab(t)} style={{
                background: tab===t?"#1e3a5f":"transparent",
                border:"1px solid", borderColor: tab===t?C.blue:C.border,
                color: tab===t?C.text:C.muted,
                borderRadius:6, padding:"5px 14px", cursor:"pointer", fontSize:12, fontWeight:600,
                textTransform:"capitalize",
              }}>{t}</button>
            ))}
          </div>
        </div>

        <div style={{ display:"flex", alignItems:"center", gap:14 }}>
          {/* Summary pills */}
          {summary.total_servers && (
            <div style={{ display:"flex", gap:8, fontSize:12 }}>
              <span style={{ background:`${C.normal}15`, color:C.normal, padding:"4px 12px", borderRadius:99, fontWeight:700, border:`1px solid ${C.normal}30` }}>
                ● {summary.normal} Normal
              </span>
              {summary.alerting > 0 && (
                <span style={{ background:`${C.critical}15`, color:C.critical, padding:"4px 12px", borderRadius:99, fontWeight:700, border:`1px solid ${C.critical}30` }}>
                  ■ {summary.alerting} Alert
                </span>
              )}
              <span style={{ background:`${C.blue}15`, color:C.cyan, padding:"4px 12px", borderRadius:99, fontWeight:600, border:`1px solid ${C.blue}30` }}>
                ⚡ {summary.total_power_w}W total
              </span>
              <span style={{ background:`${C.blue}10`, color:C.blue, padding:"4px 12px", borderRadius:99, fontWeight:600 }}>
                ❤ {summary.avg_health_score} health
              </span>
            </div>
          )}
          <span style={{ fontSize:11, color:C.muted }}>↻ {countdown}s</span>
          <button onClick={fetchAll} disabled={loading} style={{
            background: loading?"#1e2d45":C.blue, color:"#fff", border:"none",
            borderRadius:6, padding:"6px 16px", cursor:loading?"not-allowed":"pointer",
            fontSize:12, fontWeight:700,
          }}>
            {loading?"…":"Refresh"}
          </button>
        </div>
      </div>

      <div style={{ padding:"24px 28px", maxWidth:1200, margin:"0 auto" }}>

        {/* Error */}
        {error && (
          <div style={{ background:"#450a0a", border:`1px solid ${C.critical}`, borderRadius:10,
            padding:"12px 18px", marginBottom:20, color:C.critical, fontSize:13 }}>
            ❌ Backend unreachable: <strong>{error}</strong>
            <span style={{ color:C.muted, marginLeft:10 }}>→ run: uvicorn main:app --reload</span>
          </div>
        )}

        {/* ── Dashboard tab ── */}
        {tab==="dashboard" && (
          <>
            {/* Alert banner */}
            {alerting.length > 0 && (
              <div style={{ background:"#450a0a", border:`1px solid ${C.critical}44`,
                borderRadius:12, padding:"14px 20px", marginBottom:24,
                display:"flex", alignItems:"center", gap:14 }}>
                <span style={{ fontSize:22, animation:"pulse 1s infinite" }}>🚨</span>
                <div>
                  <div style={{ fontWeight:800, color:C.critical, fontSize:15 }}>
                    {alerting.length} Server{alerting.length>1?"s":""} in Alert State
                  </div>
                  <div style={{ fontSize:12, color:"#fca5a5", marginTop:2 }}>
                    {alerting.map(s=>`${s.server_id} (${s.overall_status})`).join(" · ")}
                    {" — "}Email alerts sent automatically · 15-min cooldown
                  </div>
                </div>
              </div>
            )}

            {/* Server cards */}
            <div style={{ display:"flex", flexWrap:"wrap", gap:18 }}>
              {servers.length === 0 ? (
                <p style={{ color:C.muted }}>Connecting to backend…</p>
              ) : servers.map(s=>(
                <ServerCard key={s.server_id} server={s} histData={history[s.server_id]}/>
              ))}
            </div>

            {/* Fleet metrics row */}
            {servers.length > 0 && (
              <div style={{ marginTop:24, background:C.card, borderRadius:12, padding:"18px 22px",
                border:`1px solid ${C.border}` }}>
                <div style={{ fontSize:12, color:C.muted, fontWeight:600, letterSpacing:1,
                  textTransform:"uppercase", marginBottom:14 }}>
                  Fleet Power Breakdown — All Servers
                </div>
                <div style={{ display:"flex", gap:24, flexWrap:"wrap" }}>
                  {["S1","S2","S3"].map(sid=>{
                    const s = servers.find(x=>x.server_id===sid);
                    if (!s) return null;
                    const cfg = STATUS_CFG[s.overall_status]||STATUS_CFG.NORMAL;
                    return (
                      <div key={sid} style={{ flex:"1 1 200px", minWidth:200 }}>
                        <div style={{ fontSize:13, fontWeight:700, color:cfg.color, marginBottom:10 }}>
                          {cfg.icon} {sid} — {s.server_type}
                        </div>
                        {["cpu_power_w","memory_power_w","storage_power_w","cooling_power_w"].map(k=>{
                          const comp = s.components?.find(c=>c.name===k);
                          const label = k.replace("_power_w","").replace("_"," ");
                          const color = comp ? (COMP_COLOR[comp.status]||C.normal) : C.normal;
                          return (
                            <div key={k} style={{ display:"flex", justifyContent:"space-between",
                              fontSize:12, marginBottom:4, color:C.muted }}>
                              <span style={{ textTransform:"capitalize" }}>{label}</span>
                              <span style={{ color, fontWeight:600 }}>{s[k]}W</span>
                            </div>
                          );
                        })}
                        <div style={{ borderTop:`1px solid ${C.border}`, marginTop:8, paddingTop:8,
                          display:"flex", justifyContent:"space-between", fontSize:13, fontWeight:800 }}>
                          <span style={{ color:C.muted }}>Total</span>
                          <span style={{ color:cfg.color }}>{s.total_power_w}W</span>
                        </div>
                        <Spark data={history[sid]||[]} metricKey="total_power_w" color={cfg.color} width={200} height={32}/>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* ── Alerts tab ── */}
        {tab==="alerts" && (
          <div>
            <div style={{ fontSize:15, fontWeight:800, color:C.text, marginBottom:16 }}>
              🚨 Alert History ({alerts.length} recent)
            </div>
            <AlertFeed alerts={alerts}/>
          </div>
        )}
      </div>

      <style>{`
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
        ::-webkit-scrollbar{width:6px} ::-webkit-scrollbar-track{background:#0a0e1a}
        ::-webkit-scrollbar-thumb{background:#1e3a5f;border-radius:3px}
        * { box-sizing:border-box; }
      `}</style>
    </div>
  );
}
