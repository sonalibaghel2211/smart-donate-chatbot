import { useCallback, useEffect, useState } from "react";

type Reply = { id: string; title: string; text: string };
type Note = { id: string; text: string; createdAt: string; agent: { name: string } };
type History = { id: string; status: string; updatedAt: string; messages: { content: string }[] };
type Workspace = {
  replies: Reply[];
  notes?: Note[];
  history?: History[];
  conversation?: { priority: string; shop: string; lastCustomerMessageAt: string | null; lastAgentMessageAt: string | null };
};

export function SupportWorkspace({ conversationId, onReply, onHistory }: {
  conversationId: string;
  onReply: (text: string) => void;
  onHistory: (id: string) => void;
}) {
  const [data, setData] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch(`/api/support/workspace?conversationId=${encodeURIComponent(conversationId)}`);
    if (!response.ok) throw new Error("Could not load support tools.");
    return await response.json() as Workspace;
  }, [conversationId]);
  useEffect(() => {
    let active = true;
    setData(null); setError(""); setNote(""); setTitle(""); setTemplate("");
    load().then(value => { if (active) setData(value); }).catch(() => { if (active) setError("Could not load support tools."); });
    return () => { active = false; };
  }, [load]);
  const update = async (body: object) => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/support/workspace", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, conversationId }) });
      if (!response.ok) throw new Error("Could not save support changes.");
      setData(await load());
      if ("action" in body && body.action === "note") setNote("");
      if ("action" in body && body.action === "saveReply") { setTitle(""); setTemplate(""); }
    } catch { setError("Could not save or refresh support tools. Check before retrying."); }
    finally { setBusy(false); }
  };
  return <section className="support-workspace" aria-label="Agent tools">
    <h3>Agent tools</h3>
    <p className="support-workspace__intro">Manage this conversation and prepare replies.</p>
    <details><summary>Customer details and history</summary>
      <div className="support-workspace__panel">
        <p><strong>Store</strong><br />{data?.conversation?.shop || "Loading…"}</p>
        <strong>Previous conversations</strong>
        <div className="support-workspace__items">
          {data?.history?.map(item => <button type="button" key={item.id} className="support-workspace__history" onClick={() => onHistory(item.id)}>
            <small>{new Date(item.updatedAt).toLocaleDateString()} · {item.status.replaceAll("_", " ")}</small>
            <span>{item.messages[0]?.content || "No customer message"}</span>
          </button>)}
        </div>
        {data?.history?.length === 0 && <p>No other conversations found.</p>}
      </div>
    </details>
    <details><summary>Priority and alerts</summary>
      <div className="support-workspace__panel">
      <label>Conversation priority <select disabled={busy || !data} value={data?.conversation?.priority ?? "NORMAL"}
        onChange={event => void update({ action: "priority", priority: event.target.value })}>
        {["URGENT", "HIGH", "NORMAL", "LOW"].map(p => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}
      </select></label>
      <p>Choose Urgent for outages, High for blocked work, Normal for usual questions, or Low for minor requests. High and Urgent notify eligible agents.</p>
      </div>
    </details>
    <details><summary>Saved replies</summary>
      <div className="support-workspace__panel">
        <p>Select a saved reply to put it in the reply box for review.</p>
        {data?.replies.map(reply => <div className="support-workspace__reply" key={reply.id}>
          <strong>{reply.title}</strong><p>{reply.text}</p>
          <div className="support-workspace__actions">
            <button type="button" onClick={() => onReply(reply.text)}>Use reply</button>
            <button type="button" disabled={busy} onClick={() => void update({ action: "deleteReply", id: reply.id })}>Delete</button>
          </div>
        </div>)}
        <strong>Create a template</strong>
        <label>Template title<input placeholder="e.g. Request a screenshot" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} /></label>
        <label>Reply text<textarea placeholder="Write the reusable reply" value={template} maxLength={1000} onChange={e => setTemplate(e.target.value)} /></label>
        <div className="support-workspace__actions"><button type="button" disabled={busy || !title.trim() || !template.trim()} onClick={() => void update({ action: "saveReply", title, text: template })}>Save template</button></div>
      </div>
    </details>
    <details><summary>Private agent notes</summary>
      <div className="support-workspace__panel">
        <p>Visible to authorized agents only. Customers cannot see these notes.</p>
        {data?.notes?.map(item => <div className="support-workspace__reply" key={item.id}><strong>{item.agent.name}</strong><p>{item.text}</p></div>)}
        <label>Private note<textarea placeholder="Write a private note" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /></label>
        <div className="support-workspace__actions"><button type="button" disabled={busy || !note.trim()} onClick={() => void update({ action: "note", text: note })}>Add note</button></div>
      </div>
    </details>
    {error && <p role="alert">{error}</p>}
  </section>;
}
