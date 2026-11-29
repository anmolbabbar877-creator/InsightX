import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, BarChart3, Bot, BrainCircuit, ChevronDown,
  CircleHelp, Database, Download, FileSpreadsheet,
  FileText, LayoutDashboard, Menu, Moon, Search,
  Settings, ShieldCheck, Sparkles, Sun, Upload,
  WandSparkles, X, Zap, RefreshCw, Send, AlertCircle,
  CheckCircle2, LoaderCircle
} from "lucide-react";

import {
  getDatasets, uploadDataset, getOverview, getPreview,
  getInsights, getGeminiModels, askAI, runML,
  createPDF, reportURL
} from "./api";

import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis,
  Tooltip, CartesianGrid, BarChart, Bar, PieChart,
  Pie, Cell
} from "recharts";

const NAV = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "explorer", label: "Data Explorer", icon: Database },
  { id: "insights", label: "Data Insights", icon: BarChart3 },
  { id: "analyst", label: "AI Analyst", icon: Bot },
  { id: "ml", label: "Machine Learning", icon: BrainCircuit },
  { id: "reports", label: "Reports", icon: FileText },
  { id: "settings", label: "Settings", icon: Settings }
];

const COLORS = ["#9875ff", "#45d6bb", "#f3b66d", "#ef7b9d", "#62a5ff"];

function errorMessage(error) {
  return error?.response?.data?.detail || error.message || "Something went wrong.";
}

function quickDatasetAnswer(summary) {
  if (!summary) return "Upload a dataset to get a quick snapshot.";

  const parts = [
    `Quick local snapshot: ${summary.rows ?? 0} rows across ${summary.columns ?? 0} columns.`
  ];

  if (summary.missing_values) {
    parts.push(`${summary.missing_values} cells are missing.`);
  } else {
    parts.push("No values are missing.");
  }

  if (summary.duplicate_rows) {
    parts.push(`${summary.duplicate_rows} duplicate rows were found.`);
  }

  const number = value => Number.isFinite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : "not available";
  const stats = Object.entries(summary.statistics || {}).slice(0, 3);
  if (stats.length) {
    parts.push(`Numeric highlights: ${stats.map(([name, values]) =>
      `${name} mean ${number(values.mean)} (range ${number(values.min)}–${number(values.max)})`
    ).join("; ")}.`);
  }

  const strongest = [...(summary.correlations || [])]
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))[0];
  if (strongest) {
    parts.push(`Strongest numeric relationship shown is ${strongest.x} with ${strongest.y} (r=${number(strongest.value)}).`);
  }

  return parts.join(" ");
}

function StatCard({ icon: Icon, label, value, note }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon"><Icon size={18} /></span>
      </div>
      <div className="stat-value">{value ?? "—"}</div>
      <div className="stat-note">{note}</div>
    </div>
  );
}

function EmptyState({ title, description }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><FileSpreadsheet size={28} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState("dashboard");
  const [theme, setTheme] = useState(
    () => localStorage.getItem("insightx-theme") || "dark"
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [datasets, setDatasets] = useState([]);
  const [datasetId, setDatasetId] = useState("");
  const [overview, setOverview] = useState(null);
  const [preview, setPreview] = useState(null);
  const [insights, setInsights] = useState(null);
  const [models, setModels] = useState(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [answerIsQuick, setAnswerIsQuick] = useState(false);
  const [mlResult, setMlResult] = useState(null);
  const [target, setTarget] = useState("");
  const [task, setTask] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [uploading, setUploading] = useState(false);
  const [reports, setReports] = useState([]);

  const hasData = Boolean(overview);

  const refresh = useCallback(async (id = datasetId) => {
    if (!id) {
      setOverview(null);
      setPreview(null);
      setInsights(null);
      return;
    }

    setLoading(true);
    setError("");

    try {
      const [o, p, i] = await Promise.all([
        getOverview(id),
        getPreview(id),
        getInsights(id)
      ]);

      setOverview(o);
      setPreview(p);
      setInsights(i);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [datasetId]);

  const loadDatasets = useCallback(async () => {
    try {
      const data = await getDatasets();
      setDatasets(data);

      if (data.length) {
        setDatasetId(current => {
          const next = current || data[0].id;
          return next;
        });
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("insightx-theme", theme);
  }, [theme]);

  useEffect(() => {
    loadDatasets();
  }, [loadDatasets]);

  useEffect(() => {
    if (datasetId) refresh(datasetId);
  }, [datasetId, refresh]);

  useEffect(() => {
    if (page === "settings") {
      getGeminiModels()
        .then(setModels)
        .catch(err => setModels({ error: errorMessage(err) }));
    }
  }, [page]);

  const summary = overview?.summary;
  const numericColumns = summary?.numeric_columns || [];

  const filteredRows = useMemo(() => {
    if (!preview) return [];
    const term = search.toLowerCase();

    return preview.rows.filter(row =>
      Object.values(row).some(value =>
        String(value ?? "").toLowerCase().includes(term)
      )
    );
  }, [preview, search]);

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setError("");
    setNotice("");

    try {
      const result = await uploadDataset(file);
      setNotice(`Successfully uploaded ${result.filename}`);
      const data = await getDatasets();
      setDatasets(data);
      setDatasetId(result.dataset_id);
      setPage("dashboard");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  async function handleAsk(event) {
    event.preventDefault();
    if (!question.trim()) return;

    setAiLoading(true);
    setError("");
    setAnswer(quickDatasetAnswer(summary));
    setAnswerIsQuick(true);

    try {
      const result = await askAI(question, datasetId || undefined);
      setAnswer(result.answer);
      setAnswerIsQuick(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAiLoading(false);
    }
  }

  async function handleML() {
    setLoading(true);
    setError("");
    setMlResult(null);

    try {
      const result = await runML(
        target || undefined,
        task,
        datasetId || undefined
      );
      setMlResult(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleReport() {
    setError("");

    try {
      const result = await createPDF(datasetId || undefined);
      setReports(old => [result, ...old]);
      window.open(reportURL(result.filename), "_blank", "noopener,noreferrer");
      setNotice("Your PDF report has been generated.");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const chartData = useMemo(() => {
    if (!overview?.chart_data) return [];

    const first = numericColumns[0];
    return overview.chart_data
      .filter(item => item.column === first)
      .map(item => ({ name: `Row ${item.index}`, value: item.value }));
  }, [overview, numericColumns]);

  const pieData = [
    { name: "Numeric", value: summary?.numeric_columns?.length || 0 },
    { name: "Categorical", value: summary?.categorical_columns?.length || 0 }
  ].filter(item => item.value > 0);

  function navigate(id) {
    setPage(id);
    setSidebarOpen(false);
    setError("");
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><Activity size={21} /></div>
          <div>
            <div className="brand-name">insight<span>x</span></div>
            <div className="brand-caption">DATA INTELLIGENCE</div>
          </div>
          <button className="mobile-close icon-button" onClick={() => setSidebarOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div className="workspace-label">WORKSPACE</div>
        <nav className="nav-list">
          {NAV.map(item => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => navigate(item.id)}
                className={`nav-item ${page === item.id ? "active" : ""}`}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.id === "analyst" && <span className="nav-dot" />}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="upgrade-card">
            <div className="upgrade-icon"><Sparkles size={17} /></div>
            <strong>Explore your data</strong>
            <p>Turn raw data into meaningful decisions.</p>
            <button onClick={() => navigate("analyst")}>Open AI Analyst <span>↗</span></button>
          </div>
          <div className="profile-row">
            <div className="avatar">IX</div>
            <div><strong>InsightX Studio</strong><small>Personal workspace</small></div>
          </div>
        </div>
      </aside>

      {sidebarOpen && <div className="mobile-overlay" onClick={() => setSidebarOpen(false)} />}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button mobile-menu" onClick={() => setSidebarOpen(true)}>
              <Menu size={20} />
            </button>
            <div className="breadcrumb">Workspace <span>/</span> {NAV.find(x => x.id === page)?.label}</div>
          </div>

          <div className="topbar-actions">
            <div className="connection"><span /> API connected locally</div>
            <button className="icon-button theme-button" title="Toggle theme"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <label className="upload-button">
              <Upload size={16} />
              <span>{uploading ? "Uploading..." : "Upload data"}</span>
              <input type="file" accept=".csv,.xlsx" onChange={handleUpload} disabled={uploading} />
            </label>
          </div>
        </header>

        <div className="page-content">
          {error && (
            <div className="alert alert-error">
              <AlertCircle size={18} /> <span>{error}</span>
              <button onClick={() => setError("")}><X size={16} /></button>
            </div>
          )}

          {notice && (
            <div className="alert alert-success">
              <CheckCircle2 size={18} /> <span>{notice}</span>
              <button onClick={() => setNotice("")}><X size={16} /></button>
            </div>
          )}

          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> INSIGHTX STUDIO</div>
              <h1>{NAV.find(x => x.id === page)?.label}</h1>
              <p>
                {page === "dashboard" && "Your data intelligence, all in one place."}
                {page === "explorer" && "Explore, inspect and understand your datasets."}
                {page === "insights" && "Discover patterns and data quality signals."}
                {page === "analyst" && "Ask questions and get AI-powered analysis."}
                {page === "ml" && "Experiment with machine learning on your data."}
                {page === "reports" && "Generate and access your analytical reports."}
                {page === "settings" && "Manage your workspace and AI connection."}
              </p>
            </div>

            {datasets.length > 0 && (
              <div className="dataset-select-wrap">
                <Database size={16} />
                <select value={datasetId} onChange={e => setDatasetId(e.target.value)}>
                  {datasets.map(d => (
                    <option key={d.id} value={d.id}>{d.filename}</option>
                  ))}
                </select>
                <ChevronDown size={15} />
              </div>
            )}
          </div>

          {loading && <div className="loading-line"><span /></div>}

          {!hasData && !loading && page !== "settings" && (
            <EmptyState
              title="Your workspace is ready"
              description="Upload a CSV or XLSX dataset to start exploring your data, generating insights and using AI analysis."
            />
          )}

          {page === "dashboard" && hasData && (
            <>
              <div className="welcome-banner">
                <div>
                  <div className="banner-tag"><Zap size={13} /> DATA INTELLIGENCE OVERVIEW</div>
                  <h2>Make your data<br /><span>work smarter.</span></h2>
                  <p>Your latest dataset is loaded and ready for exploration.</p>
                  <button onClick={() => navigate("insights")}>Explore insights <span>↗</span></button>
                </div>
                <div className="banner-art">
                  <div className="orb orb-one" />
                  <div className="orb orb-two" />
                  <div className="orb-core"><BarChart3 size={55} /></div>
                  <div className="floating-chip chip-one">AI powered</div>
                  <div className="floating-chip chip-two">Live analysis</div>
                </div>
              </div>

              <div className="section-heading"><div><h2>Dataset overview</h2><p>Key metrics from your uploaded data</p></div>
                <button className="subtle-button" onClick={() => refresh()}><RefreshCw size={14} /> Refresh</button>
              </div>

              <div className="stats-grid">
                <StatCard icon={Database} label="Total records" value={summary.rows?.toLocaleString()} note="Rows in dataset" />
                <StatCard icon={BarChart3} label="Total columns" value={summary.columns} note="Available features" />
                <StatCard icon={AlertCircle} label="Missing values" value={summary.missing_values} note={`${summary.missing_percentage}% of all cells`} />
                <StatCard icon={ShieldCheck} label="Duplicate rows" value={summary.duplicate_rows} note="Repeated records" />
              </div>

              <div className="dashboard-grid">
                <section className="panel chart-panel">
                  <div className="panel-heading"><div><h3>Data distribution</h3><p>{numericColumns[0] || "Column"} · first 100 records</p></div><span className="panel-pill">NUMERIC</span></div>
                  {chartData.length ? (
                    <div className="chart-wrap">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={chartData}>
                          <defs><linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#9875ff" stopOpacity={0.35} />
                            <stop offset="100%" stopColor="#9875ff" stopOpacity={0} />
                          </linearGradient></defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                          <XAxis dataKey="name" tick={{ fill: "var(--muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fill: "var(--muted)", fontSize: 11 }} axisLine={false} tickLine={false} />
                          <Tooltip contentStyle={{ background: "var(--panel)", border: "1px solid var(--border)", borderRadius: 12 }} />
                          <Area type="monotone" dataKey="value" stroke="#9875ff" strokeWidth={2.5} fill="url(#chartFill)" />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  ) : <p className="muted">No numeric columns available.</p>}
                </section>

                <section className="panel distribution-panel">
                  <div className="panel-heading"><div><h3>Column composition</h3><p>Data type breakdown</p></div></div>
                  <div className="donut-wrap">
                    {pieData.length ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={58} outerRadius={85} paddingAngle={5}>
                            {pieData.map((entry, index) => <Cell key={entry.name} fill={COLORS[index]} />)}
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : <p className="muted">No columns available.</p>}
                  </div>
                  <div className="legend-list">
                    {pieData.map((item, i) => <div key={item.name}><span style={{ background: COLORS[i] }} />{item.name}<strong>{item.value}</strong></div>)}
                  </div>
                </section>
              </div>

              <section className="panel">
                <div className="panel-heading"><div><h3>Quick actions</h3><p>Continue working with your dataset</p></div></div>
                <div className="quick-grid">
                  <button onClick={() => navigate("explorer")}><Database /><strong>Explore data</strong><small>View dataset rows</small></button>
                  <button onClick={() => navigate("analyst")}><Bot /><strong>Ask AI Analyst</strong><small>Get dataset answers</small></button>
                  <button onClick={() => navigate("ml")}><BrainCircuit /><strong>Run ML</strong><small>Build a model</small></button>
                  <button onClick={handleReport}><FileText /><strong>Generate report</strong><small>Export a PDF</small></button>
                </div>
              </section>
            </>
          )}

          {page === "explorer" && hasData && (
            <section className="panel">
              <div className="panel-heading explorer-heading">
                <div><h3>Dataset preview</h3><p>{preview?.total_rows} records · {preview?.columns.length} columns</p></div>
                <div className="search-box"><Search size={15} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search all columns..." /></div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead><tr>{preview?.columns.map(col => <th key={col}>{col}</th>)}</tr></thead>
                  <tbody>
                    {filteredRows.map((row, index) => (
                      <tr key={index}>{preview.columns.map(col => <td key={col}>{String(row[col] ?? "—")}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="table-footer">Showing {filteredRows.length} of {preview?.total_rows} records · Preview limit 50</p>
            </section>
          )}

          {page === "insights" && hasData && (
            <>
              <div className="stats-grid">
                <StatCard icon={AlertCircle} label="Missing values" value={summary.missing_values} note={`${summary.missing_percentage}% missing`} />
                <StatCard icon={Activity} label="Duplicates" value={summary.duplicate_rows} note="Repeated rows" />
                <StatCard icon={BarChart3} label="Numeric features" value={numericColumns.length} note="Numerical columns" />
                <StatCard icon={Database} label="Categorical features" value={summary.categorical_columns.length} note="Non-numeric columns" />
              </div>
              <section className="panel">
                <div className="panel-heading"><div><h3>Data quality recommendations</h3><p>Automatically detected observations</p></div><Sparkles size={19} className="purple-text" /></div>
                <div className="recommendations">
                  {insights?.recommendations.map((item, i) => <div className="recommendation" key={i}><span><WandSparkles size={17} /></span><p>{item}</p></div>)}
                </div>
              </section>
              <section className="panel">
                <div className="panel-heading"><div><h3>Numerical statistics</h3><p>Summary of numerical features</p></div></div>
                <div className="table-scroll"><table>
                  <thead><tr><th>Column</th><th>Mean</th><th>Median</th><th>Min</th><th>Max</th><th>Std Dev</th></tr></thead>
                  <tbody>{Object.entries(summary.statistics).map(([col, s]) => <tr key={col}>
                    <td><strong>{col}</strong></td><td>{Number(s.mean).toFixed(2)}</td><td>{Number(s.median).toFixed(2)}</td><td>{Number(s.min).toFixed(2)}</td><td>{Number(s.max).toFixed(2)}</td><td>{s.std == null ? "—" : Number(s.std).toFixed(2)}</td>
                  </tr>)}</tbody>
                </table></div>
              </section>
              <section className="panel">
                <div className="panel-heading"><div><h3>Correlation analysis</h3><p>Relationships between numerical columns</p></div></div>
                {summary.correlations.length ? <div className="correlation-list">
                  {summary.correlations.map((c, i) => <div key={i}><span>{c.x} ↔ {c.y}</span><div className="correlation-track"><span style={{ width: `${Math.abs(c.value) * 100}%` }} /></div><strong>{c.value.toFixed(2)}</strong></div>)}
                </div> : <p className="muted">At least two numerical columns are required.</p>}
              </section>
            </>
          )}

          {page === "analyst" && (
            <div className="analyst-layout">
              <section className="panel analyst-main">
                <div className="ai-heading"><div className="ai-icon"><Bot size={24} /></div><div><h3>InsightX AI Analyst</h3><p>Powered by Google Gemini</p></div><span className="online-pill">● READY</span></div>
                <div className="chat-intro"><Sparkles size={24} /><h2>Ask your data anything.</h2><p>Ask questions about patterns, statistics, trends and data quality in your uploaded dataset.</p></div>
                <div className="suggestion-grid">
                  {["Summarize my dataset", "What data quality issues exist?", "Explain the numerical statistics", "What patterns should I investigate?"].map(text =>
                    <button key={text} onClick={() => setQuestion(text)}>{text}<span>↗</span></button>
                  )}
                </div>
                {answer && <div className="ai-answer"><div className="answer-label"><Sparkles size={15} /> {answerIsQuick ? (aiLoading ? "QUICK SNAPSHOT · GEMINI IS WORKING" : "QUICK DATA SNAPSHOT") : "AI RESPONSE"}</div><p>{answer}</p></div>}
                <form className="chat-input" onSubmit={handleAsk}>
                  <input value={question} onChange={e => setQuestion(e.target.value)} placeholder="Ask a question about your dataset..." />
                  <button type="submit" disabled={aiLoading || !question.trim() || !hasData}>{aiLoading ? <LoaderCircle className="spin" size={18} /> : <Send size={18} />}</button>
                </form>
                <p className="chat-disclaimer" aria-live="polite">{aiLoading ? "A quick local snapshot is shown now while Gemini prepares a detailed answer." : "AI responses can be inaccurate. Verify important findings against your data."}</p>
              </section>
              <section className="panel analyst-side">
                <div className="panel-heading"><div><h3>Dataset context</h3><p>Current analysis source</p></div></div>
                {hasData ? <>
                  <div className="context-stat"><span>Records</span><strong>{summary.rows}</strong></div>
                  <div className="context-stat"><span>Features</span><strong>{summary.columns}</strong></div>
                  <div className="context-stat"><span>Numeric columns</span><strong>{numericColumns.length}</strong></div>
                  <div className="context-stat"><span>Missing values</span><strong>{summary.missing_values}</strong></div>
                </> : <p className="muted">Upload a dataset to begin.</p>}
                <div className="privacy-note"><ShieldCheck size={17} /><span>Your Gemini key remains on the backend. Dataset context is sent to Gemini when you ask a question.</span></div>
              </section>
            </div>
          )}

          {page === "ml" && (
            <section className="panel ml-panel">
              <div className="panel-heading"><div><h3>Machine learning studio</h3><p>Run a baseline model on numerical dataset features</p></div><BrainCircuit size={22} className="purple-text" /></div>
              {!hasData ? <p className="muted">Upload a dataset first.</p> : <>
                <div className="form-grid">
                  <label>Target column (optional)
                    <select value={target} onChange={e => setTarget(e.target.value)}>
                      <option value="">No target · clustering</option>
                      {numericColumns.map(col => <option key={col} value={col}>{col}</option>)}
                    </select>
                  </label>
                  <label>Task
                    <select value={task} onChange={e => setTask(e.target.value)}>
                      <option value="auto">Automatic detection</option>
                      <option value="classification">Classification</option>
                      <option value="regression">Regression</option>
                    </select>
                  </label>
                </div>
                <div className="info-note"><CircleHelp size={17} /> Without a target, InsightX performs K-Means clustering. With a target, it trains a Random Forest baseline on numeric columns.</div>
                <button className="primary-button" onClick={handleML} disabled={loading}><BrainCircuit size={17} /> {loading ? "Analyzing..." : "Run machine learning"}</button>
                {mlResult && <div className="ml-result">
                  <div className="answer-label"><CheckCircle2 size={15} /> MODEL RESULTS</div>
                  <h3>{mlResult.task?.toUpperCase()}</h3>
                  <div className="ml-metrics">
                    {Object.entries(mlResult).filter(([key, value]) => typeof value === "number" && key !== "inertia").map(([key, value]) =>
                      <div key={key}><small>{key.replaceAll("_", " ")}</small><strong>{Number(value).toFixed(4)}</strong></div>
                    )}
                    {mlResult.inertia != null && <div><small>Inertia</small><strong>{mlResult.inertia}</strong></div>}
                  </div>
                  {mlResult.cluster_counts && <pre>{JSON.stringify(mlResult.cluster_counts, null, 2)}</pre>}
                </div>}
              </>}
            </section>
          )}

          {page === "reports" && (
            <section className="panel">
              <div className="panel-heading"><div><h3>Report centre</h3><p>Export dataset analysis as PDF</p></div><FileText size={22} className="purple-text" /></div>
              <div className="report-card">
                <div className="report-icon"><FileText size={28} /></div>
                <div><strong>InsightX Analytics Report</strong><p>Dataset overview, data quality and numerical statistics.</p></div>
                <button className="primary-button" onClick={handleReport} disabled={!hasData}><Download size={16} /> Generate PDF</button>
              </div>
              {reports.map(report => <div className="report-row" key={report.filename}><FileText size={18} /><span>{report.filename}</span><a href={reportURL(report.filename)} target="_blank" rel="noreferrer">Download ↗</a></div>)}
            </section>
          )}

          {page === "settings" && (
            <>
              <section className="panel settings-panel">
                <div className="panel-heading"><div><h3>Appearance</h3><p>Personalize the InsightX workspace</p></div><Sun size={20} /></div>
                <div className="setting-row"><div><strong>Interface theme</strong><p>Switch between Obsidian dark and clean light mode.</p></div>
                  <button className="theme-toggle" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? <><Moon size={16} /> Dark mode</> : <><Sun size={16} /> Light mode</>}</button>
                </div>
              </section>
              <section className="panel settings-panel">
                <div className="panel-heading"><div><h3>AI connection</h3><p>Gemini model discovery status</p></div><Bot size={20} /></div>
                {models?.error ? <div className="alert alert-error">{models.error}</div> :
                  models ? <>
                    <div className="setting-row"><div><strong>Connection status</strong><p>Models returned by the Gemini API.</p></div><span className="online-pill">● CONNECTED</span></div>
                    <div className="setting-row"><div><strong>Selected model</strong><p>{models.selected_model}</p></div><span className="panel-pill">DISCOVERED</span></div>
                    <div className="model-list"><strong>Available models</strong>{models.models.map(model => <span key={model}>{model}</span>)}</div>
                  </> : <button className="subtle-button" onClick={() => getGeminiModels().then(setModels).catch(e => setModels({ error: errorMessage(e) }))}><RefreshCw size={15} /> Check Gemini connection</button>}
              </section>
              <section className="panel settings-panel">
                <div className="panel-heading"><div><h3>Workspace information</h3><p>Local development configuration</p></div><Settings size={20} /></div>
                <div className="context-stat"><span>Frontend</span><strong>React + Vite</strong></div>
                <div className="context-stat"><span>Backend</span><strong>FastAPI</strong></div>
                <div className="context-stat"><span>Database</span><strong>SQLite</strong></div>
              </section>
            </>
          )}

          <footer className="footer"><span>INSIGHTX STUDIO</span><span>Built for better data decisions · v1.0</span></footer>
        </div>
      </main>
    </div>
  );
}
