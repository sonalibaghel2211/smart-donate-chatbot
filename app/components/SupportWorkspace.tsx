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
  return <section className="support-assist" aria-label="Agent tools">
    <details><summary>Customer details and history</summary>
      <p>{data?.conversation?.shop || "Loading…"}</p>
      {data?.history?.map(item => <p key={item.id}><button type="button" onClick={() => onHistory(item.id)}>
        {new Date(item.updatedAt).toLocaleDateString()} · {item.status.replaceAll("_", " ")} · {item.messages[0]?.content || "No customer message"}
      </button></p>)}
      {data?.history?.length === 0 && <p>No other conversations found.</p>}
    </details>
    <details><summary>Priority and alerts</summary>
      <label>Priority <select disabled={busy || !data} value={data?.conversation?.priority ?? "NORMAL"}
        onChange={event => void update({ action: "priority", priority: event.target.value })}>
        {["URGENT", "HIGH", "NORMAL", "LOW"].map(p => <option key={p}>{p}</option>)}
      </select></label>
      <p>High and urgent changes notify assigned agents, or all eligible agents if unassigned.</p>
    </details>
    <details><summary>Saved replies</summary>
      {data?.replies.map(reply => <p key={reply.id}><button type="button" onClick={() => onReply(reply.text)}>{reply.title}</button>
        <button type="button" disabled={busy} onClick={() => void update({ action: "deleteReply", id: reply.id })}>Delete</button></p>)}
      <input placeholder="Template title" value={title} maxLength={100} onChange={e => setTitle(e.target.value)} />
      <textarea placeholder="Reusable reply" value={template} maxLength={1000} onChange={e => setTemplate(e.target.value)} />
      <button type="button" disabled={busy || !title.trim() || !template.trim()} onClick={() => void update({ action: "saveReply", title, text: template })}>Save template</button>
    </details>
    <details><summary>Private agent notes</summary>
      <p>Visible to authorized agents only.</p>
      {data?.notes?.map(item => <p key={item.id}><strong>{item.agent.name}</strong> · {item.text}</p>)}
      <textarea placeholder="Write a private note" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
      <button type="button" disabled={busy || !note.trim()} onClick={() => void update({ action: "note", text: note })}>Add note</button>
    </details>
    {error && <p role="alert">{error}</p>}
  </section>;
}
