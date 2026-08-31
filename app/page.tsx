"use client";

import { FormEvent, useEffect, useState } from "react";
import type { AnalysisResult } from "@/lib/types";

type Message = { role: "user" | "assistant"; text?: string; result?: AnalysisResult };

const examples = [
  "How is our pipeline looking for Renewables?",
  "What is our revenue and receivables position?",
  "Show operational status by sector",
  "Give me an aggregate leadership update",
];

const productionApiUrl = "https://skylark-signal-api.onrender.com";
const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_BASE_URL || (process.env.NODE_ENV === "production" ? productionApiUrl : "")
).replace(/\/$/, "");

export default function Home() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [connection, setConnection] = useState<{ ok: boolean; text: string }>({ ok: false, text: "Checking monday.com…" });

  useEffect(() => {
    fetch(`${apiBaseUrl}/api/health`).then((response) => response.json()).then((data) => {
      if (data.ok) setConnection({ ok: true, text: `Live · ${data.deals} deals · ${data.workOrders} work orders` });
      else setConnection({ ok: false, text: data.configured ? "monday.com needs attention" : "Configuration required" });
    }).catch(() => setConnection({ ok: false, text: "Connection unavailable" }));
  }, []);

  async function ask(event?: FormEvent) {
    event?.preventDefault();
    const nextQuestion = question.trim();
    if (!nextQuestion || loading) return;
    setMessages((current) => [...current, { role: "user", text: nextQuestion }]);
    setQuestion("");
    setLoading(true);
    try {
      const response = await fetch(`${apiBaseUrl}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: nextQuestion }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "The agent could not answer.");
      setMessages((current) => [...current, { role: "assistant", result: data }]);
    } catch (error) {
      setMessages((current) => [...current, { role: "assistant", text: error instanceof Error ? error.message : "The agent could not answer." }]);
    } finally { setLoading(false); }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">S</div><div className="brand-name">Skylark Signal</div></div>
        <div><div className="eyebrow">Founder intelligence</div><h1>Ask the business.</h1><p>Live answers from your monday.com Deals and Work Orders boards, with the data caveats kept visible.</p></div>
        <div className="examples"><div className="eyebrow">Try a question</div>{examples.map((example) => <button className="example" key={example} onClick={() => setQuestion(example)}>{example}</button>)}</div>
        <div className="connection"><div className="connection-row"><span className={`dot ${connection.ok ? "live" : "warn"}`} />{connection.ok ? "monday.com connected" : "monday.com status"}</div><small>{connection.text}<br />Read-only analysis · refreshed per question</small></div>
      </aside>
      <main className="main">
        <header className="topbar"><h2>Business intelligence workspace</h2><span>Deals + Work Orders</span></header>
        <section className="chat">
          {!messages.length && <div className="welcome"><div className="eyebrow">Start with a founder-level question</div><h3>What should the leadership team know?</h3><p>The agent supports pipeline health, revenue and receivables, sector performance, operational status, and aggregate cross-board views.</p></div>}
          {messages.map((message, index) => <div className={`message ${message.role}`} key={`${message.role}-${index}`}>
            {message.text && <div className="bubble">{message.text}</div>}
            {message.result && <div className="answer-card">
              <div><div className="eyebrow">{message.result.plan.intent ?? "Agent response"}</div><h3>{message.result.title}</h3></div>
              <div className="bubble">{message.result.answer}</div>
              {!!message.result.metrics.length && <div className="metrics">{message.result.metrics.map((metric) => <div className="metric" key={`${metric.label}-${metric.value}`}><div className="metric-label">{metric.label}</div><div className="metric-value">{metric.value}</div>{metric.detail && <div className="metric-detail">{metric.detail}</div>}</div>)}</div>}
              {!!message.result.insights.length && <div className="answer-section"><h4>What stands out</h4><ul>{message.result.insights.map((insight) => <li key={insight}>{insight}</li>)}</ul></div>}
              {!!message.result.plan.assumptions.length && <div className="answer-section assumptions"><h4>Interpretation used</h4><ul>{message.result.plan.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul></div>}
              {!!message.result.caveats.length && <div className="answer-section caveats"><h4>Data quality notes</h4><ul>{message.result.caveats.map((caveat) => <li key={caveat}>{caveat}</li>)}</ul></div>}
              <div className="metric-detail">Source: live monday.com boards · {message.result.dataSummary.deals} deals · {message.result.dataSummary.workOrders} work orders</div>
            </div>}
          </div>)}
          {loading && <div className="message assistant"><div className="bubble">Reading monday.com and calculating the answer…</div></div>}
        </section>
        <form className="composer" onSubmit={ask}><div className="composer-inner"><textarea value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about pipeline, revenue, sectors, or operations…" rows={1} aria-label="Business question" /><button className="send" type="submit" disabled={loading || !question.trim()}>Ask</button></div></form>
      </main>
    </div>
  );
}
